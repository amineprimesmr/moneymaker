// Frais Stripe réels : chaque paiement a une « balance transaction » qui dit exactement ce que Stripe a gardé.
// On l'écrit sur la vente (`feeMicros`, dans la devise du paiement) ; sans elle, finance.ts estime.

import Stripe from "stripe";
import { db } from "./store";

const DAY = 86400000;
const SALES = new Set(["INITIAL_PURCHASE", "NON_RENEWING_PURCHASE", "TRIAL_CONVERTED", "RENEWAL"]);

/** Frais réels ramenés au montant de la vente : Stripe peut les donner dans une autre devise, leur part reste la même. Pure — unit-tested. */
export function realFeeMicros(amountMicros: number, bt: { amount?: number; fee?: number } | string | null | undefined): number | null {
  if (!bt || typeof bt === "string" || !(Number(bt.amount) > 0) || typeof bt.fee !== "number" || !(amountMicros > 0)) return null;
  return Math.round(amountMicros * Math.min(1, Math.max(0, bt.fee / bt.amount!)));
}

/** Une clé restreinte peut ne pas avoir le droit de lire le solde : la synchro continue alors sans les frais réels. */
export const canReadFees = (stripe: Stripe) => stripe.charges.list({ limit: 1, expand: ["data.balance_transaction"] }).then(() => true, () => false);

/** Écrit les frais réels sur la transaction et sur l'événement de vente (flux de l'app). */
export async function recordFee(pid: string, tx: FirebaseFirestore.QueryDocumentSnapshot, purchaseId: string, ch: Stripe.Charge) {
  if (typeof tx.get("feeMicros") === "number") return false;
  const feeMicros = realFeeMicros(Number(tx.get("amountMicros")), ch.balance_transaction as any);
  if (feeMicros === null) return false;
  await tx.ref.update({ feeMicros });
  const events = await db.collection(`projects/${pid}/events`).where("purchaseId", "==", purchaseId).select("type", "at", "purchasedAt").get();
  await Promise.all(events.docs.filter(e => SALES.has(e.get("type")) && Math.abs(Number(e.get("purchasedAt") ?? e.get("at")) - Number(tx.get("at"))) < 2 * DAY)
    .map(e => e.ref.update({ feeMicros })));
  return true;
}
