// Ce que les clients paient → ce que le store ou Stripe garde → ce qui te revient.
//
//   Payé par les clients
//   − App Store et Google Play : TVA du pays (le store la reverse à l'État) puis commission (15 %, 26 % ou 30 %)
//   − Stripe : ses frais réels, relus sur chaque paiement (stripeFees.ts) ; estimés tant qu'ils ne sont pas connus
//   = pour toi
//
// Rien d'autre : pas d'impôts, pas de cotisations, pas de charges (retirés le 1er janv. 2027).
// Une seule fonction (`feesOf`) fait ce calcul pour toute l'app : accueil, widgets, notifications, graphiques, virements.

import { db } from "./store";
import { convertMicros } from "./engine";

// ── TVA gardée par les stores (prix affichés TTC), par pays de l'acheteur ─────
export const VAT: Record<string, number> = {
  AT: 0.20, BE: 0.21, BG: 0.20, HR: 0.25, CY: 0.19, CZ: 0.21, DK: 0.25, EE: 0.24, FI: 0.255, FR: 0.20, DE: 0.19, GR: 0.24,
  HU: 0.27, IE: 0.23, IT: 0.22, LV: 0.21, LT: 0.21, LU: 0.17, MT: 0.18, NL: 0.21, PL: 0.23, PT: 0.23, RO: 0.21, SK: 0.23,
  SI: 0.22, ES: 0.21, SE: 0.25, GB: 0.20, NO: 0.25, CH: 0.081, IS: 0.24, TR: 0.20, RU: 0.20, UA: 0.20, JP: 0.10, KR: 0.10,
  AU: 0.10, NZ: 0.15, IN: 0.18, ZA: 0.15, SG: 0.09, TW: 0.05, ID: 0.12, TH: 0.07, MY: 0.08, PH: 0.12, VN: 0.10, SA: 0.15,
  AE: 0.05, IL: 0.18, EG: 0.14, MA: 0.20, NG: 0.075, KE: 0.16, MX: 0.16, CL: 0.19, CO: 0.19, AR: 0.21, PE: 0.18, BR: 0,
  // Prix hors taxe sur les stores (taxes de vente ajoutées ou inexistantes) : US, CA, HK…
  US: 0, CA: 0, HK: 0,
};


const EU = new Set(["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"]);
/** Nouvelles conditions d'Apple dans l'UE : 26 % au lieu de 30 % hors Small Business Program. */
const APPLE_EU_26 = Date.UTC(2026, 9, 1);

export interface FinanceSettings {
  /** Programme Small Business d'Apple : 15 %. Sinon 30 % (26 % dans l'UE depuis le 1er oct. 2026). Inscription à faire chez Apple. */
  appleSmallBusiness: boolean;
  googleRate: number;
  /** Estimation des frais Stripe, seulement quand le montant réel n'est pas encore connu. */
  stripePercent: number;   // ex. 0.015
  stripeFixed: number;     // en euros, ex. 0.25
  /** Retirer les commissions versées aux affiliés des ventes qu'ils ont apportées. */
  deductAffiliates: boolean;
  /** Part de la vente reversée à l'affilié (Process : 40 %). */
  affiliateRate: number;
}

export const DEFAULT_FINANCE: FinanceSettings = {
  appleSmallBusiness: true, googleRate: 0.15, stripePercent: 0.015, stripeFixed: 0.25, deductAffiliates: false, affiliateRate: 0.4,
};

/** Valide les réglages envoyés (taux entre 0 et 1). Les anciens réglages fiscaux sont ignorés. Pure — unit-tested. */
export function sanitizeFinance(input: any, current: FinanceSettings = DEFAULT_FINANCE): FinanceSettings {
  const next: FinanceSettings = { ...DEFAULT_FINANCE };
  for (const k of Object.keys(DEFAULT_FINANCE) as (keyof FinanceSettings)[]) if (typeof current?.[k] === typeof DEFAULT_FINANCE[k]) (next as any)[k] = current[k];
  const rate = (k: keyof FinanceSettings, max = 1) => {
    if (input?.[k] === undefined) return;
    const v = Number(input[k]);
    if (!Number.isFinite(v) || v < 0 || v > max) throw new Error(`invalid_${String(k)}`);
    (next as any)[k] = v;
  };
  for (const k of ["googleRate", "stripePercent", "affiliateRate"] as const) rate(k);
  rate("stripeFixed", 10);
  for (const k of ["appleSmallBusiness", "deductAffiliates"] as const) if (typeof input?.[k] === "boolean") next[k] = input[k];
  return next;
}

export interface Tx {
  store: string; amountMicros: number; currency: string; country?: string | null; kind: string; isSandbox?: boolean; at: number; periodMonths?: number; affiliate?: boolean;
  /** Frais Stripe réels de ce paiement, dans la devise du paiement (stripeFees.ts). */
  feeMicros?: number | null;
}

export interface Fees { grossMicros: number; vatMicros: number; storeFeeMicros: number; paymentFeeMicros: number; affiliateMicros: number; netMicros: number; estimated: boolean }

/** Pure : ce que le store ou Stripe garde sur un paiement (montants dans la devise du paiement, non arrondis) — unit-tested.
 *  Un remboursement rend la TVA et la commission d'un store ; Stripe, lui, garde ses frais. */
export function feesOf(t: Pick<Tx, "store" | "amountMicros" | "currency" | "country" | "at" | "affiliate" | "feeMicros">, s: FinanceSettings): Fees {
  const gross = t.amountMicros, cc = (t.country ?? "").toUpperCase();
  let vat = 0, store = 0, pay = 0, estimated = false;
  if (t.store === "app_store" || t.store === "mac_app_store" || t.store === "play_store") {
    vat = gross - gross / (1 + (VAT[cc] ?? 0));
    const rate = t.store === "play_store" ? s.googleRate : s.appleSmallBusiness ? 0.15 : EU.has(cc) && t.at >= APPLE_EU_26 ? 0.26 : 0.30;
    store = (gross - vat) * rate;
    estimated = true;
  } else if (t.store === "stripe" && gross > 0) {
    estimated = typeof t.feeMicros !== "number";
    pay = estimated ? gross * s.stripePercent + convertMicros(s.stripeFixed * 1e6, "EUR", t.currency) : t.feeMicros!;
    pay = Math.min(gross, pay);
  }
  const affiliate = s.deductAffiliates && t.affiliate ? (gross - vat) * s.affiliateRate : 0;
  return { grossMicros: gross, vatMicros: vat, storeFeeMicros: store, paymentFeeMicros: pay, affiliateMicros: affiliate, netMicros: gross - vat - store - pay - affiliate, estimated };
}

/** La même transaction, montants « sans les frais » : tout ce qui additionne des transactions donne alors du net. Pure — unit-tested. */
export function netTx<T extends Record<string, any>>(t: T, s: FinanceSettings): T {
  if (!t.amountMicros) return t;
  const net = Math.round(feesOf(t as any, s).netMicros);
  return { ...t, amountMicros: net, ...(typeof t.amountMicrosProject === "number" ? { amountMicrosProject: Math.round(t.amountMicrosProject * net / t.amountMicros) } : {}) };
}

/** Achat ou événement (prix `priceMicros`) en net : sert au MRR et au flux. Un remboursement retire ce que la vente t'avait rapporté
 *  chez un store, et le montant entier chez Stripe. Pure — unit-tested. */
export function netPrice<T extends Record<string, any>>(p: T, s: FinanceSettings, refund = false): T {
  if (!p.priceMicros || p.priceMicros < 0 || !p.currency) return p;
  const sign = refund ? -1 : 1;
  const at = p.latestPurchaseAt ?? p.purchasedAt ?? p.at ?? Date.now();
  return { ...p, priceMicros: Math.round(sign * feesOf({ store: p.store, amountMicros: sign * p.priceMicros, currency: p.currency, country: p.country, at, affiliate: p.affiliate, feeMicros: p.feeMicros }, s).netMicros) };
}

export interface Waterfall {
  currency: string; days: number;
  /** Payé par les clients, remboursements déduits. */
  grossMicros: number;
  refundsMicros: number;
  /** Gardé par les stores et Stripe : TVA des stores + commissions + frais de paiement. */
  withheldMicros: number;
  vatMicros: number; storeFeesMicros: number; paymentFeesMicros: number;
  affiliateMicros: number; affiliateSales: number;
  /** Pour toi. */
  netRevenueMicros: number;
  byStore: Record<string, { grossMicros: number; vatMicros: number; feesMicros: number; netMicros: number; estimated: boolean }>;
  settings: FinanceSettings;
}

/** Pure : payé par les clients → pour toi, sur une liste de transactions — unit-tested. */
export function computeWaterfall(txs: Tx[], s: FinanceSettings, currency: string, days: number): Waterfall {
  const w: Waterfall = { currency, days, grossMicros: 0, refundsMicros: 0, withheldMicros: 0, vatMicros: 0, storeFeesMicros: 0, paymentFeesMicros: 0,
    affiliateMicros: 0, affiliateSales: 0, netRevenueMicros: 0, byStore: {}, settings: s };
  for (const t of txs) {
    if (t.isSandbox || !t.amountMicros) continue;
    const f = feesOf(t, s);
    const k = convertMicros(t.amountMicros, t.currency, currency) / t.amountMicros; // conversion vers la devise affichée
    const b = (w.byStore[t.store] ??= { grossMicros: 0, vatMicros: 0, feesMicros: 0, netMicros: 0, estimated: false });
    b.grossMicros += f.grossMicros * k; b.vatMicros += f.vatMicros * k; b.netMicros += f.netMicros * k;
    b.feesMicros += (f.storeFeeMicros + f.paymentFeeMicros + f.affiliateMicros) * k;
    b.estimated ||= f.estimated;
    w.grossMicros += f.grossMicros * k; w.vatMicros += f.vatMicros * k; w.storeFeesMicros += f.storeFeeMicros * k; w.paymentFeesMicros += f.paymentFeeMicros * k;
    w.affiliateMicros += f.affiliateMicros * k;
    if (f.affiliateMicros > 0) w.affiliateSales++;
    if (t.amountMicros < 0) w.refundsMicros -= f.grossMicros * k;
  }
  for (const k of ["grossMicros", "refundsMicros", "vatMicros", "storeFeesMicros", "paymentFeesMicros", "affiliateMicros"] as const) w[k] = Math.round(w[k]);
  w.withheldMicros = w.vatMicros + w.storeFeesMicros + w.paymentFeesMicros;
  w.netRevenueMicros = w.grossMicros - w.withheldMicros - w.affiliateMicros;
  for (const b of Object.values(w.byStore)) for (const k of ["grossMicros", "vatMicros", "feesMicros", "netMicros"] as const) b[k] = Math.round(b[k]);
  return w;
}

export async function financeSettings(uid: string): Promise<FinanceSettings> {
  return sanitizeFinance({}, (await db.doc(`users/${uid}/settings/finance`).get()).data() as FinanceSettings ?? DEFAULT_FINANCE);
}

/** Réglages à appliquer quand l'appel demande les montants sans les frais (`?net=1`), sinon undefined. */
export async function netSettings(query: Record<string, unknown>, uid?: string): Promise<FinanceSettings | undefined> {
  if (query.net !== "1") return undefined;
  return uid ? financeSettings(uid) : DEFAULT_FINANCE;
}

export async function waterfallFor(uid: string, days: number, projectIds?: string[], currency?: string, sinceAt?: number) {
  const snap = await db.collection("projects").where("members", "array-contains", uid).select("config.currency").get();
  const docs = projectIds?.length ? snap.docs.filter(d => projectIds.includes(d.id)) : snap.docs;
  const cur = currency ?? docs[0]?.get("config.currency") ?? "EUR";
  const since = sinceAt ?? Date.now() - days * 86400000;
  const txs = (await Promise.all(docs.map(async p =>
    (await db.collection(`projects/${p.id}/transactions`).where("at", ">=", since)
      .select("store", "amountMicros", "currency", "country", "kind", "isSandbox", "at", "periodMonths", "affiliate", "feeMicros").get()).docs.map(d => d.data() as Tx)))).flat();
  return computeWaterfall(txs, await financeSettings(uid), cur, days);
}
