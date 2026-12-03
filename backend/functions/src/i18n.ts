// Textes générés côté serveur (push APNs, alertes, étapes de configuration) en français et en anglais.
// Chaque appareil enregistre sa langue (`lang` dans users/{uid}/devices/{id}) ; les documents stockés
// (insights, anomalies, résumés) gardent `title`/`body` en français et ajoutent `titleEn`/`bodyEn`.

export type Lang = "fr" | "en";

/** "fr" → fr, toute autre valeur → en ; absent → `fallback` (fr par défaut, compatibilité). */
export function normLang(v: unknown, fallback: Lang = "fr"): Lang {
  if (v === undefined || v === null || v === "") return fallback;
  return String(v).toLowerCase().startsWith("fr") ? "fr" : "en";
}

export const LOCALE: Record<Lang, string> = { fr: "fr-FR", en: "en-US" };

/** Montant en micros, formaté à la manière de la langue (9,99 € / €9.99). */
export function money(lang: Lang, micros: number, currency: string, maxFrac?: number) {
  const v = micros / 1e6;
  return new Intl.NumberFormat(LOCALE[lang], { style: "currency", currency: currency || "EUR", maximumFractionDigits: maxFrac ?? (Math.abs(v) >= 1000 ? 0 : 2) }).format(v);
}

/** Pluriel simple : fr = singulier pour 0 et 1, en = singulier pour 1. */
export const plural = (lang: Lang, n: number, one: string, many: string) => (lang === "fr" ? n > 1 : n !== 1) ? many : one;

// ── Notifications d'événements ──────────────────────────────────────────────

export const EVENT_TITLES: Record<Lang, Record<string, string>> = {
  fr: {
    INITIAL_PURCHASE: "Nouvel abonné", NON_RENEWING_PURCHASE: "Nouvel achat", TRIAL_CONVERTED: "Essai converti", RENEWAL: "Renouvellement",
    TRIAL_STARTED: "Essai démarré", CANCELLATION: "Abonnement résilié", TRIAL_CANCELLATION: "Essai annulé", EXPIRATION: "Abonnement expiré",
    TRIAL_EXPIRATION: "Essai terminé sans achat", BILLING_ISSUE: "Problème de paiement", BILLING_RECOVERED: "Paiement récupéré",
    REFUND: "Remboursement", REFUND_REQUESTED: "Demande de remboursement", REFUND_DECLINED: "Remboursement refusé par Apple",
    REFUND_REVERSED: "Remboursement annulé", REVOKED: "Accès révoqué", UNCANCELLATION: "Réabonné", PRODUCT_CHANGE: "Changement de formule",
    PAUSED: "Abonnement en pause", GRANT: "Accès offert", TEST: "Notification de test",
  },
  en: {
    INITIAL_PURCHASE: "New subscriber", NON_RENEWING_PURCHASE: "New purchase", TRIAL_CONVERTED: "Trial converted", RENEWAL: "Renewal",
    TRIAL_STARTED: "Trial started", CANCELLATION: "Subscription cancelled", TRIAL_CANCELLATION: "Trial cancelled", EXPIRATION: "Subscription expired",
    TRIAL_EXPIRATION: "Trial ended without purchase", BILLING_ISSUE: "Billing issue", BILLING_RECOVERED: "Payment recovered",
    REFUND: "Refund", REFUND_REQUESTED: "Refund requested", REFUND_DECLINED: "Refund declined by Apple",
    REFUND_REVERSED: "Refund reversed", REVOKED: "Access revoked", UNCANCELLATION: "Resubscribed", PRODUCT_CHANGE: "Plan changed",
    PAUSED: "Subscription paused", GRANT: "Access granted", TEST: "Test notification",
  },
};

/** Notifications d'événements calquées sur l'app RevenueCat : titre « 🇫🇷 Trial Cancellation ❌ », sous-titre = nom de l'app,
 *  corps « A customer just cancelled their free trial of X Pro weekly. ». Formulations anglaises reprises des modèles
 *  officiels de RevenueCat (intégrations Slack/Discord) ; le français suit la même structure. */
type RcText = { title: string; body: (p: string, amount: string) => string };
const forAmt = (lang: Lang, a: string) => a ? (lang === "fr" ? ` pour ${a}` : ` for ${a}`) : "";
export const RC_EVENTS: Record<string, { emoji: string; fr: RcText; en: RcText }> = {
  INITIAL_PURCHASE: { emoji: "💰",
    en: { title: "New Subscription", body: (p, a) => `A customer just started a subscription of ${p}${forAmt("en", a)}.` },
    fr: { title: "Nouvel abonnement", body: (p, a) => `Un client vient de s'abonner à ${p}${forAmt("fr", a)}.` } },
  TRIAL_STARTED: { emoji: "🚀",
    en: { title: "Trial Started", body: p => `A customer just started a free trial of ${p}.` },
    fr: { title: "Essai démarré", body: p => `Un client vient de démarrer un essai gratuit de ${p}.` } },
  TRIAL_CONVERTED: { emoji: "💰",
    en: { title: "Trial Conversion", body: (p, a) => `A customer just converted from a free trial of ${p}${forAmt("en", a)}.` },
    fr: { title: "Essai converti", body: (p, a) => `Un client vient de passer de l'essai gratuit à ${p}${forAmt("fr", a)}.` } },
  TRIAL_CANCELLATION: { emoji: "❌",
    en: { title: "Trial Cancellation", body: p => `A customer just cancelled their free trial of ${p}.` },
    fr: { title: "Essai annulé", body: p => `Un client vient d'annuler son essai gratuit de ${p}.` } },
  RENEWAL: { emoji: "💰",
    en: { title: "Renewal", body: (p, a) => `A customer just renewed their subscription of ${p}${forAmt("en", a)}.` },
    fr: { title: "Renouvellement", body: (p, a) => `Un client vient de renouveler son abonnement ${p}${forAmt("fr", a)}.` } },
  CANCELLATION: { emoji: "❌",
    en: { title: "Cancellation", body: p => `A customer just cancelled their subscription of ${p}.` },
    fr: { title: "Résiliation", body: p => `Un client vient de résilier son abonnement ${p}.` } },
  NON_RENEWING_PURCHASE: { emoji: "💰",
    en: { title: "Purchase", body: (p, a) => `A customer just purchased ${p}${forAmt("en", a)}.` },
    fr: { title: "Achat", body: (p, a) => `Un client vient d'acheter ${p}${forAmt("fr", a)}.` } },
  BILLING_ISSUE: { emoji: "⚠️",
    en: { title: "Billing Issue", body: p => `A customer got a billing issue on ${p}.` },
    fr: { title: "Problème de paiement", body: p => `Un client a un problème de paiement sur ${p}.` } },
  PRODUCT_CHANGE: { emoji: "🔄",
    en: { title: "Product Change", body: p => `A customer just changed the product of their subscription to ${p}.` },
    fr: { title: "Changement de formule", body: p => `Un client vient de changer d'abonnement pour ${p}.` } },
  EXPIRATION: { emoji: "⌛",
    en: { title: "Expiration", body: p => `A customer's subscription of ${p} just expired.` },
    fr: { title: "Expiration", body: p => `L'abonnement ${p} d'un client vient d'expirer.` } },
  TRIAL_EXPIRATION: { emoji: "⌛",
    en: { title: "Trial Expiration", body: p => `A customer's free trial of ${p} just ended without converting.` },
    fr: { title: "Essai expiré", body: p => `L'essai gratuit de ${p} d'un client vient de se terminer sans achat.` } },
  UNCANCELLATION: { emoji: "✅",
    en: { title: "Uncancellation", body: p => `A customer just turned auto-renew back on for ${p}.` },
    fr: { title: "Réabonnement", body: p => `Un client vient de réactiver le renouvellement de ${p}.` } },
  BILLING_RECOVERED: { emoji: "✅",
    en: { title: "Billing Recovered", body: p => `A customer's payment for ${p} just went through.` },
    fr: { title: "Paiement récupéré", body: p => `Le paiement d'un client pour ${p} vient de passer.` } },
  REFUND: { emoji: "💸",
    en: { title: "Refund", body: (p, a) => `A customer was just refunded${a ? ` ${a}` : ""} for ${p}.` },
    fr: { title: "Remboursement", body: (p, a) => `Un client vient d'être remboursé${a ? ` de ${a}` : ""} pour ${p}.` } },
  REFUND_REQUESTED: { emoji: "⚠️",
    en: { title: "Refund Request", body: p => `A customer just requested a refund for ${p}.` },
    fr: { title: "Demande de remboursement", body: p => `Un client vient de demander un remboursement pour ${p}.` } },
  REFUND_DECLINED: { emoji: "✅",
    en: { title: "Refund Declined", body: p => `Apple just declined a refund request for ${p}.` },
    fr: { title: "Remboursement refusé", body: p => `Apple vient de refuser une demande de remboursement pour ${p}.` } },
  REFUND_REVERSED: { emoji: "✅",
    en: { title: "Refund Reversed", body: p => `A refund for ${p} was just reversed.` },
    fr: { title: "Remboursement annulé", body: p => `Un remboursement pour ${p} vient d'être annulé.` } },
  REVOKED: { emoji: "❌",
    en: { title: "Access Revoked", body: p => `A customer just lost access to ${p}.` },
    fr: { title: "Accès révoqué", body: p => `Un client vient de perdre l'accès à ${p}.` } },
  PAUSED: { emoji: "⏸️",
    en: { title: "Subscription Paused", body: p => `A customer just paused their subscription of ${p}.` },
    fr: { title: "Abonnement en pause", body: p => `Un client vient de mettre en pause son abonnement ${p}.` } },
  TEST: { emoji: "🔔",
    en: { title: "Test Notification", body: () => "Notifications are working." },
    fr: { title: "Notification de test", body: () => "Les notifications fonctionnent." } },
};

/** Ligne d'explication d'un événement (corps de la notification). */
export function eventHint(lang: Lang, type: string, e: { isTrial?: boolean; expiresAt?: number | null; reason?: string | null }, tz = "Europe/Paris"): string {
  const d = e.expiresAt ? new Date(e.expiresAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US", { timeZone: tz, day: "numeric", month: "short" }) : "";
  const fr: Record<string, string> = {
    CANCELLATION: d ? `Accès jusqu'au ${d}, pas de renouvellement` : "Ne sera pas renouvelé",
    BILLING_ISSUE: "Le paiement a échoué, le store réessaie",
    REFUND_REQUESTED: "Le client a demandé un remboursement",
    EXPIRATION: "L'accès a pris fin",
  };
  const en: Record<string, string> = {
    CANCELLATION: d ? `Access until ${d}, won't renew` : "Won't renew",
    BILLING_ISSUE: "Payment failed, the store is retrying",
    REFUND_REQUESTED: "The customer asked for a refund",
    EXPIRATION: "Access has ended",
  };
  return (lang === "fr" ? fr : en)[type] ?? "";
}

export function periodLabel(lang: Lang, m?: number) {
  const fr: Record<string, string> = { "12": "annuel", "1": "mensuel", "3": "trimestriel", "6": "semestriel", "0.25": "hebdo" };
  const en: Record<string, string> = { "12": "yearly", "1": "monthly", "3": "quarterly", "6": "6-month", "0.25": "weekly" };
  return m === undefined ? "" : (lang === "fr" ? fr : en)[String(m)] ?? "";
}

export const todayLabel = (lang: Lang) => lang === "fr" ? "Aujourd'hui" : "Today";
export const todayLine = (lang: Lang, amount: string) => lang === "fr" ? `Aujourd'hui : ${amount}` : `Today: ${amount}`;
/** Vente arrivée en retard (webhook rattrapé) : on dit de quand elle date au lieu du total du jour. */
export const lateSaleLine = (lang: Lang, date: string) => lang === "fr" ? `Vente du ${date} rattrapée` : `Sale from ${date}, caught up`;
export const liveActivityStart = (lang: Lang) => lang === "fr" ? "Revenus du jour en direct" : "Today's revenue, live";

// ── Classements ─────────────────────────────────────────────────────────────

export const RANK_TITLES: Record<Lang, Record<string, string>> = {
  fr: { NEW_COUNTRY: "Nouveau pays", TOP_100: "Retour dans le top 100", TOP_10: "Top 10", TOP_1: "Numéro 1 🥇", JUMP: "Forte hausse", DROP: "Forte baisse" },
  en: { NEW_COUNTRY: "New country", TOP_100: "Back in the top 100", TOP_10: "Top 10", TOP_1: "Number 1 🥇", JUMP: "Big jump", DROP: "Big drop" },
};
export const CHART_NAMES: Record<Lang, Record<string, string>> = {
  fr: { free: "Gratuites", paid: "Payantes", grossing: "Revenus" },
  en: { free: "Free", paid: "Paid", grossing: "Top Grossing" },
};
export const categoryLabel = (lang: Lang) => lang === "fr" ? "catégorie" : "category";
export const previousRank = (lang: Lang, r: number | string) => lang === "fr" ? `avant #${r}` : `was #${r}`;

// ── Récap quotidien ─────────────────────────────────────────────────────────

export function dailySummaryText(lang: Lang, t: { sales: number; renewals: number; trials: number }, net: number, currency: string) {
  const title = lang === "fr" ? `Ta journée : ${money(lang, net, currency)}` : `Your day: ${money(lang, net, currency)}`;
  let body: string;
  if (net > 0) {
    body = (lang === "fr"
      ? [`${t.sales} ${plural(lang, t.sales, "vente", "ventes")}`, t.renewals ? `${t.renewals} ${plural(lang, t.renewals, "renouvellement", "renouvellements")}` : "", t.trials ? `${t.trials} ${plural(lang, t.trials, "essai", "essais")}` : ""]
      : [`${t.sales} ${plural(lang, t.sales, "sale", "sales")}`, t.renewals ? `${t.renewals} ${plural(lang, t.renewals, "renewal", "renewals")}` : "", t.trials ? `${t.trials} ${plural(lang, t.trials, "trial", "trials")}` : ""])
      .filter(Boolean).join(" · ");
  } else if (t.trials) {
    body = lang === "fr"
      ? `${t.trials} ${plural(lang, t.trials, "essai démarré", "essais démarrés")}, pas encore de vente`
      : `${t.trials} ${plural(lang, t.trials, "trial", "trials")} started, no sales yet`;
  } else {
    body = lang === "fr" ? "Pas de vente aujourd'hui — demain sera meilleur." : "No sales today — tomorrow will be better.";
  }
  return { title, body };
}

// ── Test push ───────────────────────────────────────────────────────────────

export function testPush(lang: Lang) {
  return lang === "fr"
    ? { title: `+${money("fr", 9.99e6, "EUR")} · MoneyMaker`, subtitle: "Notification de test", body: "Nouvel abonné · mensuel · 🇫🇷 FR" }
    : { title: `+${money("en", 9.99e6, "USD")} · MoneyMaker`, subtitle: "Test notification", body: "New subscriber · monthly · 🇺🇸 US" };
}

// ── Alertes intelligentes (plan.ts) ─────────────────────────────────────────

export const insightText = {
  SALES_DROP: (lang: Lang, name: string, y: string, avg: string, days = 28) => lang === "fr"
    ? { title: `Ventes en baisse · ${name}`, body: `Hier ${y} contre ${avg} par jour en moyenne sur les ${days} jours d'avant. À vérifier : paywall, prix, classement.` }
    : { title: `Sales down · ${name}`, body: `Yesterday ${y} vs. ${avg} a day on average over the previous ${days} days. Worth checking: paywall, pricing, rankings.` },
  SALES_SPIKE: (lang: Lang, name: string, y: string, ratio: number) => lang === "fr"
    ? { title: `Journée record · ${name}`, body: `Hier ${y}, soit ${ratio.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}× ta moyenne.` }
    : { title: `Record day · ${name}`, body: `Yesterday ${y}, ${ratio.toFixed(1)}× your average.` },
  REFUND_SPIKE: (lang: Lang, name: string, n: number, avg: number) => lang === "fr"
    ? { title: `Pic de remboursements · ${name}`, body: `${n} remboursements hier (moyenne ${avg.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/jour).` }
    : { title: `Refund spike · ${name}`, body: `${n} refunds yesterday (average ${avg.toFixed(1)}/day).` },
  BILLING_FAILURES: (lang: Lang, name: string, n: number) => lang === "fr"
    ? { title: `Paiements en échec · ${name}`, body: `${n} problèmes de paiement hier : vérifie ta relance et le délai de grâce.` }
    : { title: `Failed payments · ${name}`, body: `${n} billing issues yesterday: check your dunning and grace period.` },
  FIRST_SALE_COUNTRY: (lang: Lang, name: string, cc: string) => lang === "fr"
    ? { title: `Première vente en ${cc} · ${name}`, body: `Nouveau pays : ${cc}. Pense à localiser ta fiche App Store.` }
    : { title: `First sale in ${cc} · ${name}`, body: `New country: ${cc}. Consider localizing your App Store listing.` },
};

// ── Anomalies et résumé hebdo (anomalies.ts) ────────────────────────────────

export const ANOMALY_LABEL: Record<Lang, Record<string, string>> = {
  fr: { revenue: "Revenu", newSubscriptions: "Nouveaux abonnés", trials: "Essais", refunds: "Remboursements", billingIssues: "Problèmes de paiement", churn: "Abonnements perdus" },
  en: { revenue: "Revenue", newSubscriptions: "New subscribers", trials: "Trials", refunds: "Refunds", billingIssues: "Billing issues", churn: "Lost subscriptions" },
};

export function anomalyText(lang: Lang, metric: string, up: boolean, name: string, value: string, mean: string, z: number) {
  return lang === "fr"
    ? { title: `${ANOMALY_LABEL.fr[metric]} ${up ? "inhabituellement haut" : "inhabituellement bas"} · ${name}`,
        body: `Hier ${value} contre ${mean} en moyenne sur 28 jours (z = ${z.toFixed(1)}).` }
    : { title: `${ANOMALY_LABEL.en[metric]} unusually ${up ? "high" : "low"} · ${name}`,
        body: `Yesterday ${value} vs. ${mean} on average over 28 days (z = ${z.toFixed(1)}).` };
}

export function weeklyText(lang: Lang, name: string, revenue: string, mrr: string, change: number | null, newSubs: number, top: string | null) {
  const pct = change === null ? null : `${change >= 0 ? "+" : "−"}${Math.abs(Math.round(change * 100))}`;
  if (lang === "fr") return {
    title: `Ta semaine · ${name} : ${revenue}`,
    body: [`Revenu ${revenue}${pct ? ` (${pct} % vs semaine précédente)` : ""}`, `MRR ${mrr}`, `${newSubs} ${plural("fr", newSubs, "nouvel abonné", "nouveaux abonnés")}`, top ? `top pays ${top}` : ""].filter(Boolean).join(" · "),
  };
  return {
    title: `Your week · ${name}: ${revenue}`,
    body: [`Revenue ${revenue}${pct ? ` (${pct}% vs. last week)` : ""}`, `MRR ${mrr}`, `${newSubs} ${plural("en", newSubs, "new subscriber", "new subscribers")}`, top ? `top country ${top}` : ""].filter(Boolean).join(" · "),
  };
}

// ── Pilotage (plan.ts) : versements et échéances ────────────────────────────

export function payoutLabel(lang: Lang, store: string, at?: number) {
  if (store === "stripe") return "Stripe";
  const month = at === undefined ? "" : new Date(at).toLocaleDateString(LOCALE[lang], { month: "long", timeZone: "UTC" });
  const brand = store === "app_store" ? "Apple" : "Google Play";
  return lang === "fr" ? `${brand} · ventes de ${month}` : `${brand} · ${month} sales`;
}

export const DEADLINE_LABEL: Record<Lang, Record<"urssaf" | "is" | "vat", string>> = {
  fr: { urssaf: "Déclaration URSSAF du mois", is: "Acompte d'impôt sur les sociétés", vat: "TVA OSS (ventes Stripe UE) du trimestre" },
  en: { urssaf: "Monthly URSSAF declaration", is: "Corporate tax installment", vat: "Quarterly OSS VAT (EU Stripe sales)" },
};

// ── Préréglages fiscaux (finance.ts) ────────────────────────────────────────

export const PRESET_EN: Record<string, { label: string; note: string }> = {
  micro_services: { label: "Micro-enterprise (services)", note: "URSSAF contributions ≈ 21.2% of revenue (24.6% for BNC liberal professions). VAT exemption. 1.7% flat-rate income tax only if you opted in." },
  micro_liberal: { label: "Micro-enterprise (BNC liberal)", note: "URSSAF contributions ≈ 24.6% of revenue (liberal professions). VAT exemption. 2.2% flat-rate income tax only if you opted in." },
  micro_vente: { label: "Micro-enterprise (sales)", note: "URSSAF contributions ≈ 12.3% of revenue. VAT exemption. 1% flat-rate income tax only if you opted in." },
  sasu_is: { label: "SASU (corporate tax)", note: "Corporate tax 15% up to €42,500 of profit, then 25%; dividends at the 31.4% flat tax (2026)." },
  eurl_is: { label: "EURL (corporate tax)", note: "Same as SASU; dividends above 10% of share capital are subject to TNS social contributions (not modeled)." },
  llc_us: { label: "US LLC (non-resident)", note: "0% federal tax with no US activity; you're taxed in your country of residence — set the rates accordingly." },
  uae_freezone: { label: "UAE Free Zone", note: "0% on qualifying income, otherwise 9% above AED 375,000 (≈ €94,000)." },
  custom: { label: "Custom", note: "Enter your own rates." },
};

// ── Étapes de configuration (api.ts › setupSteps) ───────────────────────────

export const SETUP_EN: Record<string, { group: string; title: string; help: string }> = {
  products: { group: "Basics", title: "Define premium access and its products", help: "List the product IDs (App Store, Play, Stripe) that unlock access. Connecting App Store Connect or Google Play imports them automatically." },
  sdk: { group: "Basics", title: "Plug the SDK into your app", help: "Copy the prompt from the Connections tab into Claude. This step completes as soon as the app calls MoneyMaker." },
  asc: { group: "App Store", title: "Connect App Store Connect", help: "App Store Connect API key (App Manager role): imports products, enables rankings and sets the notification URL." },
  appleNotifications: { group: "App Store", title: "Receive Apple server notifications", help: "V2 URL for production and sandbox (set automatically by the App Store Connect connection if it was empty). Completes on the first notification received." },
  iap: { group: "App Store", title: "Add the In-App Purchase key", help: "MoneyMaker asks Apple for the exact status (grace period, renewal) instead of relying on the receipt alone." },
  google: { group: "Google Play", title: "Connect Google Play", help: "Service account with \"Financial data\" access in Play Console." },
  googleNotifications: { group: "Google Play", title: "Receive Play notifications (RTDN)", help: "Pub/Sub topic + push subscription to the provided URL, then set the topic in Play Console → Monetization." },
  stripe: { group: "Stripe", title: "Connect Stripe", help: "One key is enough: the webhook is created and history is imported automatically." },
  firstPurchase: { group: "Validation", title: "First purchase received (sandbox or real)", help: "Make a sandbox purchase in the app: it should show up in Events within seconds." },
  appstore: { group: "Bonus", title: "Track App Store rankings", help: "Add your app and your competitors: rankings in 177 countries, alerts, reviews." },
  integrations: { group: "Bonus", title: "Connect Slack or your tools", help: "Slack/Discord to get notified of every sale, Mixpanel/Amplitude/Segment/PostHog for analytics, webhooks for your backend." },
};

// ── Messages d'erreur de l'API ──────────────────────────────────────────────────────────
// Écrits en français dans le code ; renvoyés en anglais sauf si le client demande le français.

const ERROR_EN: Record<string, string> = {
  "L'Issuer ID est absent ou mal recopié (App Store Connect › Utilisateurs et accès › Intégrations, en haut de la page)": "The Issuer ID is missing or mistyped (App Store Connect › Users and Access › Integrations, top of the page)",
  "Le Key ID est absent : garde le nom d'origine du fichier téléchargé chez Apple, ou donne le Key ID": "The Key ID is missing: keep the original file name from Apple, or give the Key ID",
  "Ce fichier n'est pas une clé Apple .p8 valide": "This file is not a valid Apple .p8 key",
  "Connecte d'abord App Store Connect : MoneyMaker doit savoir quelle app cette clé concerne": "Connect App Store Connect first: MoneyMaker needs to know which app this key is for",
  "Apple refuse cette clé. Vérifie que c'est bien une clé « Achats intégrés » (fichier SubscriptionKey_….p8), que l'Issuer ID est le bon, qu'elle n'a pas été révoquée et qu'elle vient du compte Apple qui possède l'app": "Apple rejects this key. Check that it is an In-App Purchase key (SubscriptionKey_….p8 file), that the Issuer ID is right, that it hasn't been revoked and that it comes from the Apple account that owns the app",
  "Apple ne répond pas, réessaie dans quelques minutes : rien n'a été enregistré": "Apple isn't responding, try again in a few minutes: nothing was saved",
  "Lien de dépôt inconnu": "Unknown upload link",
  "Ce lien a déjà servi : demande un nouveau lien": "This link was already used: ask for a new one",
  "Ce lien a expiré : demande un nouveau lien": "This link has expired: ask for a new one",
  "Le fichier est vide ou n'a pas été envoyé": "The file is empty or wasn't sent",
  "Fichier trop gros pour une clé": "File too large for a key",
  "C'est la clé App Store Connect (AuthKey). Ici il faut la clé « Achats intégrés », dont le fichier s'appelle SubscriptionKey_….p8": "This is the App Store Connect key (AuthKey). Here you need the In-App Purchase key, whose file is named SubscriptionKey_….p8",
  "C'est la clé « Achats intégrés » (SubscriptionKey). Ici il faut la clé API App Store Connect, dont le fichier s'appelle AuthKey_….p8": "This is the In-App Purchase key (SubscriptionKey). Here you need the App Store Connect API key, whose file is named AuthKey_….p8",
  "La clé Stripe commence par rk_ ou sk_": "The Stripe key starts with rk_ or sk_",
  "Apple refuse cette clé : vérifie que c'est une clé API App Store Connect (AuthKey_….p8), que l'Issuer ID est le bon et qu'elle n'a pas été révoquée": "Apple rejects this key: check that it is an App Store Connect API key (AuthKey_….p8), that the Issuer ID is right and that it hasn't been revoked",
  "La clé est valable mais n'a pas assez de droits : recrée-la avec le rôle « App Manager »": "The key is valid but lacks permissions: create it again with the App Manager role",
  "Le service ne répond pas, réessaie dans quelques minutes": "The service isn't responding, try again in a few minutes",
  "Filtre PostHog invalide": "Invalid PostHog filter",
  "value = taille de la cohorte ; pK = part encore abonnée K mois après le premier paiement.": "value = cohort size; pK = share still subscribed K months after the first payment.",
  "Clé d'idempotence déjà utilisée pour une autre opération": "Idempotency key already used for another operation",
  // Notes des graphiques
  "MRR actif (abonnements payés chaque mois seulement) : une résiliation compte comme perdue le jour même ; un changement de produit compte comme perte + nouveau.": "Active MRR (plans paid every month only): a cancellation counts as lost the same day; a product change counts as churn + new.",
  "Grace / relance de paiement / annulé-mais-actif ne sont connus que pour le point courant.": "Grace period, billing retry and cancelled-but-active are only known for the current point.",
  "Aucun événement de paywall enregistré pour ce projet.": "No paywall events recorded for this project.",
  "DAU inconnu : il est relevé chaque nuit à partir de customers.lastSeenAt (snapshot quotidien).": "DAU unknown: it is recorded every night from customers.lastSeenAt (daily snapshot).",
  "Mode démo : lecture seule": "Demo mode: read-only",
  "Trop de requêtes, réessaie dans une minute": "Too many requests, try again in a minute",
  "Colle ta clé personnelle PostHog": "Paste your PostHog personal key",
  "La clé APNs n'est pas encore configurée côté serveur.": "The APNs key isn't set up on the server yet.",
  "Installe l'app MoneyMaker sur iPhone, connecte-toi et autorise les notifications.": "Install the MoneyMaker app, sign in and allow notifications.",
  "Serveur PostHog invalide": "Invalid PostHog server",
  "La clé personnelle PostHog commence par phx_": "PostHog personal keys start with phx_",
  "L'identifiant du projet PostHog est un nombre": "The PostHog project ID is a number",
  "Clé PostHog refusée : il faut une clé personnelle avec le droit Query": "PostHog key rejected: use a personal key with Query access",
  "Projet PostHog introuvable": "PostHog project not found",
  "Le paiement n'est pas encore configuré.": "Payment isn't set up yet.",
  "Le paiement n'est pas encore ouvert.": "Payment isn't open yet.",
  "Transaction App Store invalide.": "Invalid App Store transaction.",
  "Cet achat est rattaché à un autre compte MoneyMaker.": "This purchase is linked to another MoneyMaker account.",
  "Envoie {\"confirm\":\"SUPPRIMER\"}": "Send {\"confirm\":\"SUPPRIMER\"}",
  "Pourcentage entre 10 et 100": "Percentage between 10 and 100",
  "Format 1.2.3": "Format 1.2.3",
  "Codes pays ISO à 2 lettres": "2-letter ISO country codes",
  "Image introuvable ou illisible à cette adresse": "Image not found or unreadable at this address",
  "Code promo inconnu ou expiré": "Unknown or expired promo code",
  "Le JSON du compte de service Google est illisible": "The Google service account JSON is unreadable",
  "L'adresse doit commencer par https://": "The address must start with https://",
  "URL https:// attendue": "https:// URL expected",
  "Au moins un poids > 0": "At least one weight > 0",
  "X-Stripe-User-Id / X-Stripe-Account-Id requis": "X-Stripe-User-Id / X-Stripe-Account-Id required",
  "Connexion en lecture seule": "Read-only connection",
  "Colle ta clé secrète MoneyMaker (mm_sk_…) dans les réglages de l'app": "Paste your MoneyMaker secret key (mm_sk_…) in the app settings",
  "Cette clé MoneyMaker appartient à un projet relié à un autre compte Stripe": "This MoneyMaker key belongs to a project linked to another Stripe account",
  "Client Stripe non relié à un utilisateur MoneyMaker": "Stripe customer not linked to a MoneyMaker user",
  "Invitation introuvable ou déjà utilisée": "Invitation not found or already used",
  "Invitation expirée": "Invitation expired",
  "Le dernier propriétaire ne peut pas quitter le projet": "The last owner can't leave the project",
  "Le dernier propriétaire ne peut pas être rétrogradé": "The last owner can't be demoted",
  "Secret de signature de l'app Stripe absent côté serveur (STRIPE_APP_SECRET)": "Stripe app signing secret missing on the server (STRIPE_APP_SECRET)",
};
const ERROR_EN_PATTERNS: [RegExp, string][] = [
  [/^Rôle « (.+) » requis \(le tien : (.+)\)$/, "Role \"$1\" required (yours: $2)"],
  [/^Le plan gratuit inclut (\d+) business\. MoneyMaker Pro \(achat unique\) les débloque tous\.$/, "The free plan includes $1 business. MoneyMaker Pro (one-time purchase) unlocks them all."],
  [/^PostHog a répondu (.+)$/, "PostHog responded $1"],
  [/^Envoie \{"confirm":"(.+)"\}$/, "Send {\"confirm\":\"$1\"}"],
  [/^Expérience (.+) : variantes figées une fois lancée$/, "Experiment $1: variants are frozen once started"],
  [/^Expérience (.+) : déjà lancée, elle ne peut plus redevenir un brouillon$/, "Experiment $1: already started, it can't become a draft again"],
  [/^Expérience (.+) : public figé une fois lancée \(seul le pourcentage peut changer\)$/, "Experiment $1: the audience is frozen once started (only the percentage can change)"],
  [/^Expérience (.+) : pas encore lancée$/, "Experiment $1: not started yet"],
  [/^Expérience (.+) : l'offre « (.+) » n'a pas de produit (.+) pour « (.+) »\. Ajoute ce produit ou limite le public aux autres plateformes\.$/, "Experiment $1: offering \"$2\" has no $3 product for \"$4\". Add it or limit the audience to the other platforms."],
  [/^Expérience (.+) : terminée, crée-en une nouvelle$/, "Experiment $1: finished, create a new one"],
  [/^Expérience (.+) : 2 à 5 variantes$/, "Experiment $1: 2 to 5 variants"],
  [/^Expérience (.+) : offre « (.+) » inconnue$/, "Experiment $1: unknown offering \"$2\""],
  [/^Placement (.+) : offre « (.+) » inconnue$/, "Placement $1: unknown offering \"$2\""],
  [/^Règle (.+) : offre « (.+) » inconnue$/, "Rule $1: unknown offering \"$2\""],
  [/^Offre (.+) : packages\[\] attendu$/, "Offering $1: packages[] expected"],
  [/^Rôles : (.+)$/, "Roles: $1"],
  [/^Cette invitation est destinée à (.+)$/, "This invitation is for $1"],
  [/^Graphiques : (.+)$/, "Charts: $1"],
  [/^URL https:\/\/… ou schéma d'app \((.+)\) attendu$/, "https://… URL or app scheme ($1) expected"],
];

/** Message d'erreur dans la langue demandée (`Accept-Language`) ; anglais par défaut. */
export function errorMessage(message: string, acceptLanguage?: string): string {
  if (normLang(acceptLanguage, "en") === "fr") return message;
  if (ERROR_EN[message]) return ERROR_EN[message];
  for (const [re, en] of ERROR_EN_PATTERNS) if (re.test(message)) return message.replace(re, en);
  return message;
}

