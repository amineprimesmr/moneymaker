import {
  SignedDataVerifier, Environment, AppStoreServerAPIClient, JWSTransactionDecodedPayload,
  JWSRenewalInfoDecodedPayload, ResponseBodyV2DecodedPayload, APIException, ExtendReasonCode, ExtendRenewalDateRequest, ExtendRenewalDateResponse,
} from "@apple/app-store-server-library";
import { APPLE_ROOT_CERTIFICATES } from "./appleRootCertificates";
import { handleConsumptionRequest, recordRefundOutcome } from "./refund";
import { toAlpha2 } from "./countries";
import { dropImportedDuplicates } from "./revenuecat";
import { PRO_PRODUCT_ID, revokeAppStorePro } from "./billing";
import { Purchase, PurchaseStatus, PurchaseType, HttpError } from "./engine";
import { Project, getCredentials, lookupIndex, upsertPurchase, mergeCustomers, recordEvent, transferPurchase } from "./store";

const ROOTS = APPLE_ROOT_CERTIFICATES;

function verifiers(project: Project) {
  const bundleId = project.config.apple?.bundleId;
  if (!bundleId) throw new HttpError(400, "apple_not_configured", "Set config.apple.bundleId first");
  const appAppleId = project.config.apple?.appAppleId;
  const list: { env: Environment; v: SignedDataVerifier }[] = [];
  if (appAppleId) list.push({ env: Environment.PRODUCTION, v: new SignedDataVerifier(ROOTS, true, Environment.PRODUCTION, bundleId, appAppleId) });
  list.push({ env: Environment.SANDBOX, v: new SignedDataVerifier(ROOTS, true, Environment.SANDBOX, bundleId) });
  return list;
}

async function tryAll<T>(project: Project, fn: (v: SignedDataVerifier) => Promise<T>): Promise<{ value: T; env: Environment }> {
  let lastError: unknown;
  for (const { env, v } of verifiers(project)) {
    try { return { value: await fn(v), env }; } catch (e) { lastError = e; }
  }
  throw new HttpError(400, "invalid_apple_signature", String((lastError as Error)?.message ?? lastError));
}

const KNOWN_PERIODS = [0.25, 1, 2, 3, 6, 12];
function periodFromDates(start?: number, end?: number): number {
  if (!start || !end || end <= start) return 0;
  const months = (end - start) / (30.4375 * 86400000);
  return KNOWN_PERIODS.reduce((best, p) => Math.abs(p - months) < Math.abs(best - months) ? p : best, 1);
}

function typeOf(t: JWSTransactionDecodedPayload): PurchaseType {
  switch (String(t.type)) {
    case "Auto-Renewable Subscription": return "subscription";
    case "Consumable": return "consumable";
    default: return "non_consumable"; // Non-Consumable, Non-Renewing Subscription (expiresDate still honoured)
  }
}

/** Apple subscription status codes: 1 active, 2 expired, 3 billing retry, 4 grace, 5 revoked. */
export function applePurchase(
  t: JWSTransactionDecodedPayload, renewal?: JWSRenewalInfoDecodedPayload, statusCode?: number, now = Date.now(),
): Purchase {
  const type = typeOf(t);
  const expiresAt = t.expiresDate ?? null;
  let status: PurchaseStatus;
  if (t.revocationDate) status = "refunded";
  else if (statusCode === 5) status = "revoked";
  else if (statusCode === 4) status = "grace";
  else if (statusCode === 3) status = "billing_retry";
  else if (statusCode === 2) status = "expired";
  else if (statusCode === 1) status = "active";
  else if (renewal?.gracePeriodExpiresDate && renewal.gracePeriodExpiresDate > now && renewal.isInBillingRetryPeriod) status = "grace";
  else if (renewal?.isInBillingRetryPeriod) status = "billing_retry";
  else status = expiresAt === null || expiresAt > now ? "active" : "expired";

  const graceEnd = renewal?.gracePeriodExpiresDate;
  return {
    id: String(t.originalTransactionId),
    store: "app_store",
    productId: String(t.productId),
    type,
    status,
    purchasedAt: t.originalPurchaseDate ?? t.purchaseDate ?? now,
    latestPurchaseAt: t.purchaseDate ?? now,
    expiresAt: status === "grace" && graceEnd ? Math.max(graceEnd, expiresAt ?? 0) : expiresAt,
    willRenew: type === "subscription" && renewal ? renewal.autoRenewStatus === 1 : false,
    isTrial: Number(t.offerType) === 1 && (String(t.offerDiscountType ?? "") === "FREE_TRIAL" || !t.price),
    isSandbox: String(t.environment) !== "Production",
    priceMicros: (t.price ?? 0) * 1000,
    currency: t.currency ?? "USD",
    periodMonths: type === "subscription" ? periodFromDates(t.purchaseDate, t.expiresDate) : 0,
    billingIssue: status === "grace" || status === "billing_retry",
    updatedAt: t.signedDate ?? now,
    country: toAlpha2(t.storefront),
  };
}

/** Uses the App Store Server API (if a key is configured) to get the authoritative renewal state. */
async function refreshFromServer(project: Project, originalTransactionId: string, env: Environment) {
  const creds = await getCredentials(project.id).catch(() => null);
  if (!creds?.apple || !project.config.apple?.bundleId) return null;
  const { issuerId, keyId, privateKey } = creds.apple;
  const client = new AppStoreServerAPIClient(privateKey, keyId, issuerId, project.config.apple.bundleId, env);
  const res = await client.getAllSubscriptionStatuses(originalTransactionId);
  const item = res.data?.flatMap(g => g.lastTransactions ?? []).find(l => l.originalTransactionId === originalTransactionId)
    ?? res.data?.[0]?.lastTransactions?.[0];
  if (!item?.signedTransactionInfo) return null;
  const v = verifiers(project).find(x => x.env === env)?.v ?? verifiers(project)[0].v;
  const tx = await v.verifyAndDecodeTransaction(item.signedTransactionInfo);
  const renewal = item.signedRenewalInfo ? await v.verifyAndDecodeRenewalInfo(item.signedRenewalInfo) : undefined;
  return applePurchase(tx, renewal, Number(item.status));
}

/** Client path: the SDK posts StoreKit 2's `jwsRepresentation` right after a purchase / on restore. */
export async function ingestAppleTransaction(project: Project, appUserId: string, signedTransaction: string, signedRenewal?: string) {
  if (typeof signedTransaction !== "string" || signedTransaction.length > 20000) throw new HttpError(400, "invalid_transaction");
  const { value: tx, env } = await tryAll(project, v => v.verifyAndDecodeTransaction(signedTransaction));
  let renewal: JWSRenewalInfoDecodedPayload | undefined;
  if (signedRenewal) renewal = (await tryAll(project, v => v.verifyAndDecodeRenewalInfo(signedRenewal)).catch(() => null))?.value;
  let purchase = applePurchase(tx, renewal);
  let renewalUnknown = !renewal;
  if (purchase.type === "subscription") {
    const fresh = await refreshFromServer(project, purchase.id, env).catch(() => null);
    if (fresh) { purchase = fresh; renewalUnknown = false; }
  }
  // A transaction already bound to another user: see the transfer below.
  let owner = await lookupIndex(project.id, `apple:${purchase.id}`);
  // A placeholder owner ($apple:…, $anon:…) — e.g. a renewal notified before the user ever opened
  // the migrated app — always hands the purchase over to the real account.
  if (owner && owner !== appUserId && owner.startsWith("$") && !appUserId.startsWith("$")) {
    await mergeCustomers(project, owner, appUserId);
    owner = appUserId;
  }
  // Même identifiant Apple, autre compte réel dans l'app (nouveau compte, compte recréé) : l'achat
  // suit le compte qui l'envoie, comme RevenueCat par défaut. Sinon l'app débloque (StoreKit) alors que
  // le serveur du client refuse (abonnement resté sur l'ancien compte).
  let transferredFrom: string | null = null;
  if (owner && owner !== appUserId && !owner.startsWith("$") && !appUserId.startsWith("$")) {
    await transferPurchase(project, owner, appUserId, purchase.id);
    transferredFrom = owner;
    owner = appUserId;
  }
  const target = owner ?? appUserId;
  await dropImportedDuplicates(project.id, target, purchase.productId, "app_store");
  const result = await upsertPurchase(project, target, purchase, [`apple:${purchase.id}`], { renewalUnknown });
  return { appUserId: target, transferredFrom, purchase, ...result };
}

/** Server path: App Store Server Notifications V2. */
export async function ingestAppleNotification(project: Project, signedPayload: string) {
  if (typeof signedPayload !== "string" || signedPayload.length > 250000) throw new HttpError(400, "invalid_payload");
  const { value: n, env } = await tryAll(project, v => v.verifyAndDecodeNotification(signedPayload)) as
    { value: ResponseBodyV2DecodedPayload; env: Environment };
  const data = n.data;
  if (!data?.signedTransactionInfo) return { ignored: String(n.notificationType) };
  const v = verifiers(project).find(x => x.env === env)!.v;
  const tx = await v.verifyAndDecodeTransaction(data.signedTransactionInfo);
  const renewal = data.signedRenewalInfo ? await v.verifyAndDecodeRenewalInfo(data.signedRenewalInfo) : undefined;
  let purchase = applePurchase(tx, renewal, data.status ? Number(data.status) : undefined);
  if (String(n.notificationType) === "REFUND" || String(n.notificationType) === "REVOKE") {
    purchase = { ...purchase, status: String(n.notificationType) === "REFUND" ? "refunded" : "revoked" };
    // MoneyMaker Pro acheté dans l'app MoneyMaker elle-même : la licence est retirée au compte.
    if (tx.bundleId === "io.moneymaker.app" && tx.productId === PRO_PRODUCT_ID) {
      await revokeAppStorePro(String(tx.originalTransactionId ?? tx.transactionId ?? "")).catch(() => null);
    }
  }
  purchase.updatedAt = n.signedDate ?? Date.now();
  const appUserId = await lookupIndex(project.id, `apple:${purchase.id}`, tx.appAccountToken ? `acct:${tx.appAccountToken.toLowerCase()}` : null)
    ?? `$apple:${purchase.id}`;
  if (!appUserId.startsWith("$")) await dropImportedDuplicates(project.id, appUserId, purchase.productId, "app_store");
  const type = String(n.notificationType);
  if (type === "CONSUMPTION_REQUEST") {
    // Refund Control: answer Apple (12 h deadline) without touching the purchase state.
    const rc = await handleConsumptionRequest(project, env, String(tx.transactionId ?? purchase.id), purchase.id, appUserId,
      (data as any).consumptionRequestReason, purchase.productId);
    // Le client a demandé un remboursement à Apple : notification et flux, comme chez RevenueCat.
    await recordEvent(project, appUserId, purchase, "REFUND_REQUESTED", {
      reason: (data as any).consumptionRequestReason ?? null, key: `apple:${tx.transactionId ?? purchase.id}:refund_requested`,
    }).catch(e => console.error("refund_requested", e));
    return { notificationType: n.notificationType, appUserId, ...rc };
  }
  const result = await upsertPurchase(project, appUserId, purchase, [`apple:${purchase.id}`]);
  if (type === "REFUND" || type === "REFUND_DECLINED") {
    await recordRefundOutcome(project, String(tx.transactionId ?? purchase.id), type === "REFUND" ? "refunded" : "declined").catch(() => null);
  }
  if (type === "REFUND_DECLINED") {
    await recordEvent(project, appUserId, purchase, "REFUND_DECLINED", { key: `apple:${tx.transactionId ?? purchase.id}:refund_declined` })
      .catch(e => console.error("refund_declined", e));
  }
  return { notificationType: n.notificationType, subtype: n.subtype, appUserId, ...result };
}

/** Jours offerts sur un abonnement Apple actif : Apple repousse le prochain paiement (parrainage, geste commercial).
 *  Limites d'Apple : 90 jours par appel, 2 appels par client et par an. `refused` = Apple a dit non, rien n'a changé ;
 *  toute autre erreur est incertaine (l'appel a pu aboutir). */
type ExtendClient = { extendSubscriptionRenewalDate(id: string, r: ExtendRenewalDateRequest): Promise<ExtendRenewalDateResponse> };
export function parseExtendDays(v: unknown): number {
  const n = typeof v === "number" ? v : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 90) throw new HttpError(400, "invalid_days", "days: 1 to 90");
  return n;
}
/** L'abonnement Apple en cours qui se renouvelle ; l'essai gratuit est exclu (Apple refuse). */
export function extendablePurchase(list: Purchase[], now = Date.now()): Purchase | null {
  return list.filter(p => p.store === "app_store" && p.type === "subscription" && p.status === "active" && p.willRenew && !p.isTrial
    && (p.expiresAt ?? 0) > now).sort((a, b) => Number(a.isSandbox) - Number(b.isSandbox) || (b.expiresAt ?? 0) - (a.expiresAt ?? 0))[0] ?? null;
}
export async function callExtend(client: ExtendClient, purchaseId: string, days: number, requestId: string): Promise<number | null> {
  let r: ExtendRenewalDateResponse;
  try {
    r = await client.extendSubscriptionRenewalDate(purchaseId, { extendByDays: days, extendReasonCode: ExtendReasonCode.OTHER, requestIdentifier: requestId });
  } catch (e) {
    if (e instanceof APIException && e.httpStatusCode >= 400 && e.httpStatusCode < 500) {
      const code = Number(e.apiError);
      throw new HttpError(409, code === 4030005 ? "extension_limit" : "extension_refused", `Apple ${e.httpStatusCode} ${e.apiError ?? ""}`.trim());
    }
    throw new HttpError(502, "apple_uncertain", "Apple did not confirm the extension");
  }
  if (r.success === false) throw new HttpError(409, "extension_refused");
  return r.effectiveDate ?? null;
}
export async function extendAppleSubscription(project: Project, appUserId: string, list: Purchase[], days: number, requestId: string) {
  const purchase = extendablePurchase(list);
  if (!purchase) throw new HttpError(409, "no_renewing_subscription");
  const creds = await getCredentials(project.id), bundleId = project.config.apple?.bundleId;
  if (!creds.apple?.privateKey || !bundleId) throw new HttpError(409, "apple_not_configured");
  const env = purchase.isSandbox ? Environment.SANDBOX : Environment.PRODUCTION;
  const client = new AppStoreServerAPIClient(creds.apple.privateKey, creds.apple.keyId, creds.apple.issuerId, bundleId, env);
  const effective = await callExtend(client, purchase.id, days, requestId);
  // Même période, nouvelle échéance : pas d'événement de renouvellement, donc pas de faux revenu.
  const fresh = await refreshFromServer(project, purchase.id, env).catch(() => null);
  if (fresh) await upsertPurchase(project, appUserId, fresh, [`apple:${purchase.id}`]).catch(e => console.error("extend refresh", e));
  return { extended: true, days, expiresAt: effective ?? fresh?.expiresAt ?? null };
}
