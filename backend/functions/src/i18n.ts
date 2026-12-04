// Textes générés côté serveur (push APNs, alertes, étapes de configuration) en fr, en, es, de, pt, ja.
// Chaque appareil enregistre sa langue (`lang` dans users/{uid}/devices/{id}) ; les documents stockés
// (insights, anomalies, résumés) gardent `title`/`body` en français, `titleEn`/`bodyEn` en anglais
// et `i18n.{es,de,pt,ja}` pour les autres langues (voir `allLangs` / `storedText`).

import { ERROR_I18N, ERROR_PATTERNS_I18N } from "./errors-i18n";

export type Lang = "fr" | "en" | "es" | "de" | "pt" | "ja";
export const LANGS: Lang[] = ["fr", "en", "es", "de", "pt", "ja"];

/** "fr" → fr, toute autre valeur → en ; absent → `fallback` (fr par défaut, compatibilité). */
export function normLang(v: unknown, fallback: Lang = "fr"): Lang {
  if (v === undefined || v === null || v === "") return fallback;
  const l = String(v).toLowerCase().slice(0, 2) as Lang;
  return LANGS.includes(l) ? l : "en";
}

export const LOCALE: Record<Lang, string> = { fr: "fr-FR", en: "en-US", es: "es-ES", de: "de-DE", pt: "pt-BR", ja: "ja-JP" };
/** Texte dans la langue, ou en anglais si elle manque. */
export const pick = <T>(m: Partial<Record<Lang, T>> & { en: T }, lang: Lang): T => m[lang] ?? m.en;

/** Montant en micros, formaté à la manière de la langue (9,99 € / €9.99). */
export function money(lang: Lang, micros: number, currency: string, maxFrac?: number) {
  const v = micros / 1e6;
  return new Intl.NumberFormat(LOCALE[lang], { style: "currency", currency: currency || "EUR", maximumFractionDigits: maxFrac ?? (Math.abs(v) >= 1000 ? 0 : 2) }).format(v);
}

/** Pluriel simple : fr = singulier pour 0 et 1, en = singulier pour 1. */
export const plural = (lang: Lang, n: number, one: string, many: string) => (lang === "fr" || lang === "pt" ? n > 1 : n !== 1) ? many : one;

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
  es: {
    INITIAL_PURCHASE: "Nuevo suscriptor", NON_RENEWING_PURCHASE: "Nueva compra", TRIAL_CONVERTED: "Prueba convertida", RENEWAL: "Renovación",
    TRIAL_STARTED: "Prueba iniciada", CANCELLATION: "Suscripción cancelada", TRIAL_CANCELLATION: "Prueba cancelada", EXPIRATION: "Suscripción vencida",
    TRIAL_EXPIRATION: "Prueba terminada sin compra", BILLING_ISSUE: "Problema de pago", BILLING_RECOVERED: "Pago recuperado",
    REFUND: "Reembolso", REFUND_REQUESTED: "Solicitud de reembolso", REFUND_DECLINED: "Reembolso rechazado por Apple",
    REFUND_REVERSED: "Reembolso anulado", REVOKED: "Acceso revocado", UNCANCELLATION: "Resuscrito", PRODUCT_CHANGE: "Cambio de plan",
    PAUSED: "Suscripción en pausa", GRANT: "Acceso otorgado", TEST: "Notificación de prueba",
  },
  de: {
    INITIAL_PURCHASE: "Neuer Abonnent", NON_RENEWING_PURCHASE: "Neuer Kauf", TRIAL_CONVERTED: "Testphase umgewandelt", RENEWAL: "Verlängerung",
    TRIAL_STARTED: "Testphase gestartet", CANCELLATION: "Abo gekündigt", TRIAL_CANCELLATION: "Testphase gekündigt", EXPIRATION: "Abo abgelaufen",
    TRIAL_EXPIRATION: "Testphase ohne Kauf beendet", BILLING_ISSUE: "Zahlungsproblem", BILLING_RECOVERED: "Zahlung nachgeholt",
    REFUND: "Erstattung", REFUND_REQUESTED: "Erstattung angefragt", REFUND_DECLINED: "Erstattung von Apple abgelehnt",
    REFUND_REVERSED: "Erstattung rückgängig gemacht", REVOKED: "Zugriff entzogen", UNCANCELLATION: "Erneut abonniert", PRODUCT_CHANGE: "Tarif gewechselt",
    PAUSED: "Abo pausiert", GRANT: "Zugriff gewährt", TEST: "Testbenachrichtigung",
  },
  pt: {
    INITIAL_PURCHASE: "Novo assinante", NON_RENEWING_PURCHASE: "Nova compra", TRIAL_CONVERTED: "Teste convertido", RENEWAL: "Renovação",
    TRIAL_STARTED: "Teste iniciado", CANCELLATION: "Assinatura cancelada", TRIAL_CANCELLATION: "Teste cancelado", EXPIRATION: "Assinatura expirada",
    TRIAL_EXPIRATION: "Teste encerrado sem compra", BILLING_ISSUE: "Problema de pagamento", BILLING_RECOVERED: "Pagamento recuperado",
    REFUND: "Reembolso", REFUND_REQUESTED: "Pedido de reembolso", REFUND_DECLINED: "Reembolso recusado pela Apple",
    REFUND_REVERSED: "Reembolso revertido", REVOKED: "Acesso revogado", UNCANCELLATION: "Reassinou", PRODUCT_CHANGE: "Mudança de plano",
    PAUSED: "Assinatura pausada", GRANT: "Acesso concedido", TEST: "Notificação de teste",
  },
  ja: {
    INITIAL_PURCHASE: "新規サブスクライバー", NON_RENEWING_PURCHASE: "新規購入", TRIAL_CONVERTED: "トライアルから有料へ", RENEWAL: "更新",
    TRIAL_STARTED: "トライアル開始", CANCELLATION: "サブスクリプション解約", TRIAL_CANCELLATION: "トライアル解約", EXPIRATION: "サブスクリプション期限切れ",
    TRIAL_EXPIRATION: "トライアル終了(購入なし)", BILLING_ISSUE: "支払いの問題", BILLING_RECOVERED: "支払い回復",
    REFUND: "返金", REFUND_REQUESTED: "返金リクエスト", REFUND_DECLINED: "Appleが返金を却下",
    REFUND_REVERSED: "返金取り消し", REVOKED: "アクセス取り消し", UNCANCELLATION: "再登録", PRODUCT_CHANGE: "プラン変更",
    PAUSED: "サブスクリプション一時停止", GRANT: "アクセス付与", TEST: "テスト通知",
  },
};

/** Notifications d'événements calquées sur l'app RevenueCat : titre « 🇫🇷 Trial Cancellation ❌ », sous-titre = nom de l'app,
 *  corps « A customer just cancelled their free trial of X Pro weekly. ». Formulations anglaises reprises des modèles
 *  officiels de RevenueCat (intégrations Slack/Discord) ; le français suit la même structure. */
type RcText = { title: string; body: (p: string, amount: string) => string };
const forAmt = (lang: Lang, a: string) => a ? (lang === "fr" ? ` pour ${a}` : ` for ${a}`) : "";
export const RC_EVENTS: Record<string, { emoji: string } & Partial<Record<Lang, RcText>> & { fr: RcText; en: RcText }> = {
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
  const d = e.expiresAt ? new Date(e.expiresAt).toLocaleDateString(LOCALE[lang], { timeZone: tz, day: "numeric", month: "short" }) : "";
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
  const more: Partial<Record<Lang, Record<string, string>>> = {
    es: { CANCELLATION: d ? `Acceso hasta el ${d}, no se renovará` : "No se renovará", BILLING_ISSUE: "El pago falló, la tienda lo reintenta", REFUND_REQUESTED: "El cliente pidió un reembolso", EXPIRATION: "El acceso terminó" },
    de: { CANCELLATION: d ? `Zugriff bis ${d}, keine Verlängerung` : "Wird nicht verlängert", BILLING_ISSUE: "Zahlung fehlgeschlagen, der Store versucht es erneut", REFUND_REQUESTED: "Der Kunde hat eine Erstattung angefragt", EXPIRATION: "Der Zugriff ist beendet" },
    pt: { CANCELLATION: d ? `Acesso até ${d}, não será renovado` : "Não será renovado", BILLING_ISSUE: "O pagamento falhou, a loja está tentando de novo", REFUND_REQUESTED: "O cliente pediu reembolso", EXPIRATION: "O acesso terminou" },
    ja: { CANCELLATION: d ? `${d}まで利用可能、更新なし` : "更新されません", BILLING_ISSUE: "支払いに失敗しました。ストアが再試行中です", REFUND_REQUESTED: "お客様が返金をリクエストしました", EXPIRATION: "アクセスが終了しました" },
  };
  return (lang === "fr" ? fr : more[lang] ?? en)[type] ?? "";
}

export function periodLabel(lang: Lang, m?: number) {
  const fr: Record<string, string> = { "12": "annuel", "1": "mensuel", "3": "trimestriel", "6": "semestriel", "0.25": "hebdo" };
  const en: Record<string, string> = { "12": "yearly", "1": "monthly", "3": "quarterly", "6": "6-month", "0.25": "weekly" };
  const more: Partial<Record<Lang, Record<string, string>>> = {
    es: { "12": "anual", "1": "mensual", "3": "trimestral", "6": "semestral", "0.25": "semanal" },
    de: { "12": "jährlich", "1": "monatlich", "3": "vierteljährlich", "6": "halbjährlich", "0.25": "wöchentlich" },
    pt: { "12": "anual", "1": "mensal", "3": "trimestral", "6": "semestral", "0.25": "semanal" },
    ja: { "12": "年額", "1": "月額", "3": "3か月", "6": "6か月", "0.25": "週額" },
  };
  return m === undefined ? "" : (lang === "fr" ? fr : more[lang] ?? en)[String(m)] ?? "";
}

export const todayLabel = (lang: Lang) => ({ fr: "Aujourd'hui", en: "Today", es: "Hoy", de: "Heute", pt: "Hoje", ja: "今日" })[lang];
export const todayLine = (lang: Lang, amount: string) => lang === "fr" ? `Aujourd'hui : ${amount}` : `${todayLabel(lang)}${lang === "ja" ? ":" : ":"} ${amount}`;
/** Vente arrivée en retard (webhook rattrapé) : on dit de quand elle date au lieu du total du jour. */
export const lateSaleLine = (lang: Lang, date: string) => ({ fr: `Vente du ${date} rattrapée`, en: `Sale from ${date}, caught up`, es: `Venta del ${date} recuperada`, de: `Verkauf vom ${date}, nachgetragen`, pt: `Venda de ${date} recuperada`, ja: `${date}の売上を反映しました` })[lang];
export const liveActivityStart = (lang: Lang) => ({ fr: "Revenus du jour en direct", en: "Today's revenue, live", es: "Ingresos de hoy en vivo", de: "Heutiger Umsatz live", pt: "Receita de hoje ao vivo", ja: "今日の売上をライブ表示" })[lang];

// ── Classements ─────────────────────────────────────────────────────────────

export const RANK_TITLES: Record<Lang, Record<string, string>> = {
  fr: { NEW_COUNTRY: "Nouveau pays", TOP_100: "Retour dans le top 100", TOP_10: "Top 10", TOP_1: "Numéro 1 🥇", JUMP: "Forte hausse", DROP: "Forte baisse" },
  en: { NEW_COUNTRY: "New country", TOP_100: "Back in the top 100", TOP_10: "Top 10", TOP_1: "Number 1 🥇", JUMP: "Big jump", DROP: "Big drop" },
  es: { NEW_COUNTRY: "Nuevo país", TOP_100: "De vuelta en el top 100", TOP_10: "Top 10", TOP_1: "Número 1 🥇", JUMP: "Gran subida", DROP: "Gran caída" },
  de: { NEW_COUNTRY: "Neues Land", TOP_100: "Zurück in den Top 100", TOP_10: "Top 10", TOP_1: "Platz 1 🥇", JUMP: "Großer Sprung", DROP: "Starker Absturz" },
  pt: { NEW_COUNTRY: "Novo país", TOP_100: "De volta ao top 100", TOP_10: "Top 10", TOP_1: "Número 1 🥇", JUMP: "Grande alta", DROP: "Grande queda" },
  ja: { NEW_COUNTRY: "新しい国", TOP_100: "トップ100に復帰", TOP_10: "トップ10", TOP_1: "1位 🥇", JUMP: "急上昇", DROP: "急降下" },
};
export const CHART_NAMES: Record<Lang, Record<string, string>> = {
  fr: { free: "Gratuites", paid: "Payantes", grossing: "Revenus" },
  en: { free: "Free", paid: "Paid", grossing: "Top Grossing" },
  es: { free: "Gratis", paid: "De pago", grossing: "Más ingresos" },
  de: { free: "Gratis", paid: "Bezahlt", grossing: "Umsatzstärkste" },
  pt: { free: "Gratuitos", paid: "Pagos", grossing: "Mais rentáveis" },
  ja: { free: "無料", paid: "有料", grossing: "売上" },
};
export const categoryLabel = (lang: Lang) => ({ fr: "catégorie", en: "category", es: "categoría", de: "Kategorie", pt: "categoria", ja: "カテゴリ" })[lang];
export const previousRank = (lang: Lang, r: number | string) => ({ fr: `avant #${r}`, en: `was #${r}`, es: `antes #${r}`, de: `vorher #${r}`, pt: `antes #${r}`, ja: `前回 #${r}` })[lang];

// ── Test push ───────────────────────────────────────────────────────────────

export function testPush(lang: Lang) {
  if (lang === "fr") return { title: `+${money("fr", 9.99e6, "EUR")} · MoneyMaker`, subtitle: "Notification de test", body: "Nouvel abonné · mensuel · 🇫🇷 FR" };
  const m: Record<Exclude<Lang, "fr">, [string, string, string, string]> = {
    en: ["USD", "Test notification", "New subscriber · monthly", "🇺🇸 US"], es: ["EUR", "Notificación de prueba", "Nuevo suscriptor · mensual", "🇪🇸 ES"],
    de: ["EUR", "Testbenachrichtigung", "Neuer Abonnent · monatlich", "🇩🇪 DE"], pt: ["BRL", "Notificação de teste", "Novo assinante · mensal", "🇧🇷 BR"],
    ja: ["JPY", "テスト通知", "新規サブスクライバー · 月額", "🇯🇵 JP"],
  };
  const [cur, subtitle, body, cc] = m[lang];
  return { title: `+${money(lang, cur === "JPY" ? 1500e6 : 9.99e6, cur)} · MoneyMaker`, subtitle, body: `${body} · ${cc}` };
}

// ── Alertes intelligentes (plan.ts) ─────────────────────────────────────────

export type Txt = { title: string; body: string };
/** Les 4 langues ajoutées au stockage (`i18n`) en plus de `title` (fr) / `titleEn` (en). */
export const EXTRA_LANGS = ["es", "de", "pt", "ja"] as const;
export type ExtraLang = typeof EXTRA_LANGS[number];
/** Génère le texte dans toutes les langues : { title, body, titleEn, bodyEn, i18n: { es, de, pt, ja } }. */
export function allLangs(f: (lang: Lang) => Txt) {
  const fr = f("fr"), en = f("en");
  const i18n = Object.fromEntries(EXTRA_LANGS.map(l => [l, f(l)])) as Record<ExtraLang, Txt>;
  return { title: fr.title, body: fr.body, titleEn: en.title, bodyEn: en.body, i18n };
}
/** Texte stocké dans la langue de l'appareil. */
export function storedText(i: { title: string; body: string; titleEn?: string; bodyEn?: string; i18n?: Partial<Record<Lang, Txt>> }, lang: Lang): Txt {
  if (lang === "fr") return { title: i.title, body: i.body };
  const t = i.i18n?.[lang];
  if (t?.title && t?.body) return t;
  return i.titleEn && i.bodyEn ? { title: i.titleEn, body: i.bodyEn } : { title: i.title, body: i.body };
}
const dec1 = (lang: Lang, v: number) => v.toLocaleString(LOCALE[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const insightText = {
  SALES_DROP: (lang: Lang, name: string, y: string, avg: string, days = 28): Txt => ({
    fr: { title: `Ventes en baisse · ${name}`, body: `Hier ${y} contre ${avg} par jour en moyenne sur les ${days} jours d'avant. À vérifier : paywall, prix, classement.` },
    en: { title: `Sales down · ${name}`, body: `Yesterday ${y} vs. ${avg} a day on average over the previous ${days} days. Worth checking: paywall, pricing, rankings.` },
    es: { title: `Ventas a la baja · ${name}`, body: `Ayer ${y} frente a ${avg} al día de media en los ${days} días anteriores. Revisa: paywall, precio, clasificación.` },
    de: { title: `Umsatz gesunken · ${name}`, body: `Gestern ${y} gegenüber durchschnittlich ${avg} pro Tag in den ${days} Tagen davor. Prüfen: Paywall, Preis, Ranking.` },
    pt: { title: `Vendas em queda · ${name}`, body: `Ontem ${y} contra ${avg} por dia em média nos ${days} dias anteriores. Vale verificar: paywall, preço, ranking.` },
    ja: { title: `売上が減少 · ${name}`, body: `昨日は${y}（直前${days}日間の1日平均は${avg}）。ペイウォール、価格、ランキングを確認しましょう。` },
  })[lang],
  SALES_SPIKE: (lang: Lang, name: string, y: string, ratio: number): Txt => {
    const r = dec1(lang, ratio);
    return ({
      fr: { title: `Journée record · ${name}`, body: `Hier ${y}, soit ${r}× ta moyenne.` },
      en: { title: `Record day · ${name}`, body: `Yesterday ${y}, ${r}× your average.` },
      es: { title: `Día récord · ${name}`, body: `Ayer ${y}, ${r}× tu media.` },
      de: { title: `Rekordtag · ${name}`, body: `Gestern ${y}, das ${r}-Fache deines Durchschnitts.` },
      pt: { title: `Dia recorde · ${name}`, body: `Ontem ${y}, ${r}× a sua média.` },
      ja: { title: `記録的な1日 · ${name}`, body: `昨日は${y}、平均の${r}倍です。` },
    })[lang];
  },
  REFUND_SPIKE: (lang: Lang, name: string, n: number, avg: number): Txt => {
    const a = dec1(lang, avg);
    return ({
      fr: { title: `Pic de remboursements · ${name}`, body: `${n} remboursements hier (moyenne ${a}/jour).` },
      en: { title: `Refund spike · ${name}`, body: `${n} refunds yesterday (average ${a}/day).` },
      es: { title: `Pico de reembolsos · ${name}`, body: `${n} reembolsos ayer (media de ${a}/día).` },
      de: { title: `Viele Erstattungen · ${name}`, body: `${n} Erstattungen gestern (Durchschnitt ${a}/Tag).` },
      pt: { title: `Pico de reembolsos · ${name}`, body: `${n} reembolsos ontem (média de ${a}/dia).` },
      ja: { title: `返金が急増 · ${name}`, body: `昨日の返金は${n}件（平均${a}件/日）。` },
    })[lang];
  },
  BILLING_FAILURES: (lang: Lang, name: string, n: number): Txt => ({
    fr: { title: `Paiements en échec · ${name}`, body: `${n} problèmes de paiement hier : vérifie ta relance et le délai de grâce.` },
    en: { title: `Failed payments · ${name}`, body: `${n} billing issues yesterday: check your dunning and grace period.` },
    es: { title: `Pagos fallidos · ${name}`, body: `${n} problemas de pago ayer: revisa tus recordatorios de cobro y el periodo de gracia.` },
    de: { title: `Fehlgeschlagene Zahlungen · ${name}`, body: `${n} Zahlungsprobleme gestern: Prüfe dein Mahnwesen und die Kulanzfrist.` },
    pt: { title: `Pagamentos com falha · ${name}`, body: `${n} problemas de pagamento ontem: verifique sua cobrança e o período de carência.` },
    ja: { title: `支払いの失敗 · ${name}`, body: `昨日の支払いの問題は${n}件。督促と猶予期間を確認しましょう。` },
  })[lang],
  FIRST_SALE_COUNTRY: (lang: Lang, name: string, cc: string): Txt => {
    const c = `${countryName(lang, cc)} ${flagOf(cc)}`;
    return ({
      fr: { title: `Nouveau pays : ${c} · ${name}`, body: `Hier, un client de ce pays a payé pour la première fois. La vente elle-même t'a déjà été notifiée.` },
      en: { title: `New country: ${c} · ${name}`, body: `Yesterday a customer from this country paid for the first time. You were already notified of the sale itself.` },
      es: { title: `Nuevo país: ${c} · ${name}`, body: `Ayer un cliente de este país pagó por primera vez. Ya se te notificó la venta.` },
      de: { title: `Neues Land: ${c} · ${name}`, body: `Gestern hat zum ersten Mal ein Kunde aus diesem Land bezahlt. Über den Verkauf selbst wurdest du bereits benachrichtigt.` },
      pt: { title: `Novo país: ${c} · ${name}`, body: `Ontem um cliente deste país pagou pela primeira vez. Você já foi notificado da venda.` },
      ja: { title: `新しい国：${c} · ${name}`, body: `昨日、この国のお客様が初めて支払いました。売上自体はすでに通知済みです。` },
    })[lang];
  },
};

// ── Anomalies et résumé hebdo (anomalies.ts) ────────────────────────────────

export const ANOMALY_LABEL: Record<Lang, Record<string, string>> = {
  fr: { revenue: "Revenu", newSubscriptions: "Nouveaux abonnés", trials: "Essais", refunds: "Remboursements", billingIssues: "Problèmes de paiement", churn: "Abonnements perdus" },
  en: { revenue: "Revenue", newSubscriptions: "New subscribers", trials: "Trials", refunds: "Refunds", billingIssues: "Billing issues", churn: "Lost subscriptions" },
  es: { revenue: "Ingresos", newSubscriptions: "Nuevos suscriptores", trials: "Pruebas", refunds: "Reembolsos", billingIssues: "Problemas de pago", churn: "Suscripciones perdidas" },
  de: { revenue: "Umsatz", newSubscriptions: "Neue Abonnenten", trials: "Testphasen", refunds: "Erstattungen", billingIssues: "Zahlungsprobleme", churn: "Verlorene Abos" },
  pt: { revenue: "Receita", newSubscriptions: "Novos assinantes", trials: "Testes", refunds: "Reembolsos", billingIssues: "Problemas de pagamento", churn: "Assinaturas perdidas" },
  ja: { revenue: "収益", newSubscriptions: "新規登録者", trials: "トライアル", refunds: "返金", billingIssues: "支払いの問題", churn: "解約" },
};

export function anomalyText(lang: Lang, metric: string, up: boolean, name: string, value: string, mean: string, z: number): Txt {
  const L = ANOMALY_LABEL[lang][metric], zs = z.toLocaleString(LOCALE[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return ({
    fr: { title: `${L} ${up ? "inhabituellement haut" : "inhabituellement bas"} · ${name}`, body: `Hier ${value} contre ${mean} en moyenne sur 28 jours (z = ${zs}).` },
    en: { title: `${L} unusually ${up ? "high" : "low"} · ${name}`, body: `Yesterday ${value} vs. ${mean} on average over 28 days (z = ${zs}).` },
    es: { title: `${L}: inusualmente ${up ? "altos" : "bajos"} · ${name}`, body: `Ayer ${value} frente a ${mean} de media en 28 días (z = ${zs}).` },
    de: { title: `${L} ungewöhnlich ${up ? "hoch" : "niedrig"} · ${name}`, body: `Gestern ${value} gegenüber durchschnittlich ${mean} über 28 Tage (z = ${zs}).` },
    pt: { title: `${L}: incomumente ${up ? "altos" : "baixos"} · ${name}`, body: `Ontem ${value} contra ${mean} em média em 28 dias (z = ${zs}).` },
    ja: { title: `${L}が異常に${up ? "高い" : "低い"} · ${name}`, body: `昨日は${value}（28日間の平均は${mean}、z = ${zs}）。` },
  })[lang];
}

export function weeklyText(lang: Lang, name: string, revenue: string, mrr: string, change: number | null, newSubs: number, top: string | null): Txt {
  const p = change === null ? null : `${change >= 0 ? "+" : "−"}${Math.abs(Math.round(change * 100))}`;
  const topName = top ? `${countryName(lang, top)} ${flagOf(top)}` : null;
  const t = ({
    fr: { title: `Ta semaine · ${name} : ${revenue}`, rev: `Revenu ${revenue}${p ? ` (${p} % vs semaine précédente)` : ""}`, subs: `${newSubs} ${plural("fr", newSubs, "nouvel abonné", "nouveaux abonnés")}`, top: topName && `top pays ${topName}` },
    en: { title: `Your week · ${name}: ${revenue}`, rev: `Revenue ${revenue}${p ? ` (${p}% vs. last week)` : ""}`, subs: `${newSubs} ${plural("en", newSubs, "new subscriber", "new subscribers")}`, top: topName && `top country ${topName}` },
    es: { title: `Tu semana · ${name}: ${revenue}`, rev: `Ingresos ${revenue}${p ? ` (${p} % vs. semana anterior)` : ""}`, subs: `${newSubs} ${plural("es", newSubs, "nuevo suscriptor", "nuevos suscriptores")}`, top: topName && `país principal ${topName}` },
    de: { title: `Deine Woche · ${name}: ${revenue}`, rev: `Umsatz ${revenue}${p ? ` (${p} % ggü. Vorwoche)` : ""}`, subs: `${newSubs} ${plural("de", newSubs, "neuer Abonnent", "neue Abonnenten")}`, top: topName && `Top-Land ${topName}` },
    pt: { title: `Sua semana · ${name}: ${revenue}`, rev: `Receita ${revenue}${p ? ` (${p}% vs. semana anterior)` : ""}`, subs: `${newSubs} ${plural("pt", newSubs, "novo assinante", "novos assinantes")}`, top: topName && `país principal ${topName}` },
    ja: { title: `今週のまとめ · ${name}：${revenue}`, rev: `収益 ${revenue}${p ? `（前週比 ${p}%）` : ""}`, subs: `新規登録者 ${newSubs}人`, top: topName && `トップの国 ${topName}` },
  })[lang];
  return { title: t.title, body: [t.rev, `MRR ${mrr}`, t.subs, t.top].filter(Boolean).join(" · ") };
}

// ── Pilotage (plan.ts) : versements et échéances ────────────────────────────

export function payoutLabel(lang: Lang, store: string, at?: number) {
  if (store === "stripe") return "Stripe";
  const month = at === undefined ? "" : new Date(at).toLocaleDateString(LOCALE[lang], { month: "long", timeZone: "UTC" });
  const brand = store === "app_store" ? "Apple" : "Google Play";
  return lang === "fr" ? `${brand} · ventes de ${month}` : `${brand} · ${month} sales`;
}

export const DEADLINE_LABEL: Record<"fr" | "en", Record<"urssaf" | "is" | "vat", string>> = {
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
  const lang = normLang(acceptLanguage, "en");
  if (lang === "fr") return message;
  if (lang !== "en") {
    const t = ERROR_I18N[lang][message];
    if (t) return t;
    for (const [re, m] of ERROR_PATTERNS_I18N) if (re.test(message)) return message.replace(re, m[lang]);
  }
  if (ERROR_EN[message]) return ERROR_EN[message];
  for (const [re, en] of ERROR_EN_PATTERNS) if (re.test(message)) return message.replace(re, en);
  return message;
}


/** Nom du pays en toutes lettres (« AE » → « Émirats arabes unis »). */
export function countryName(lang: Lang, cc: string) {
  try { return new Intl.DisplayNames([LOCALE[lang]], { type: "region" }).of(cc.toUpperCase()) ?? cc; } catch { return cc; }
}
const flagOf = (cc: string) => /^[A-Z]{2}$/i.test(cc) ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1f1a5 + c.charCodeAt(0))) : "";

/** Ligne ajoutée à la notification de vente quand le client vient d'un pays jamais vu. */
export const firstCountryLine = (lang: Lang, country: string) => ({
  fr: `🌍 Premier client de ce pays : ${country} !`, en: `🌍 First customer from ${country}!`, es: `🌍 ¡Primer cliente de ${country}!`,
  de: `🌍 Erster Kunde aus ${country}!`, pt: `🌍 Primeiro cliente de ${country}!`, ja: `🌍 ${country}から初めてのお客様です!` })[lang];

// ── Notifications d'événements : espagnol, allemand, portugais, japonais ────
type RcMore = Partial<Record<"es" | "de" | "pt" | "ja", RcText>>;
const amt = (lang: Lang, a: string) => a ? (lang === "ja" ? `(${a})` : ` ${{ es: "por", de: "für", pt: "por" }[lang as "es"]} ${a}`) : "";
const RC_MORE: Record<string, RcMore> = {
  INITIAL_PURCHASE: {
    es: { title: "Nueva suscripción", body: (p, a) => `Un cliente acaba de suscribirse a ${p}${amt("es", a)}.` },
    de: { title: "Neues Abo", body: (p, a) => `Ein Kunde hat gerade ${p}${amt("de", a)} abonniert.` },
    pt: { title: "Nova assinatura", body: (p, a) => `Um cliente acabou de assinar ${p}${amt("pt", a)}.` },
    ja: { title: "新規サブスクリプション", body: (p, a) => `お客様が ${p} に登録しました${amt("ja", a)}。` } },
  TRIAL_STARTED: {
    es: { title: "Prueba iniciada", body: p => `Un cliente acaba de iniciar una prueba gratuita de ${p}.` },
    de: { title: "Testphase gestartet", body: p => `Ein Kunde hat gerade eine kostenlose Testphase von ${p} gestartet.` },
    pt: { title: "Teste iniciado", body: p => `Um cliente acabou de iniciar um teste grátis de ${p}.` },
    ja: { title: "トライアル開始", body: p => `お客様が ${p} の無料トライアルを開始しました。` } },
  TRIAL_CONVERTED: {
    es: { title: "Prueba convertida", body: (p, a) => `Un cliente acaba de pasar de la prueba gratuita a ${p}${amt("es", a)}.` },
    de: { title: "Testphase umgewandelt", body: (p, a) => `Ein Kunde ist gerade von der Testphase zu ${p}${amt("de", a)} gewechselt.` },
    pt: { title: "Teste convertido", body: (p, a) => `Um cliente acabou de converter o teste grátis em ${p}${amt("pt", a)}.` },
    ja: { title: "トライアルから有料へ", body: (p, a) => `お客様が ${p} の無料トライアルから有料に移行しました${amt("ja", a)}。` } },
  TRIAL_CANCELLATION: {
    es: { title: "Prueba cancelada", body: p => `Un cliente acaba de cancelar su prueba gratuita de ${p}.` },
    de: { title: "Testphase gekündigt", body: p => `Ein Kunde hat gerade seine Testphase von ${p} gekündigt.` },
    pt: { title: "Teste cancelado", body: p => `Um cliente acabou de cancelar o teste grátis de ${p}.` },
    ja: { title: "トライアル解約", body: p => `お客様が ${p} の無料トライアルを解約しました。` } },
  RENEWAL: {
    es: { title: "Renovación", body: (p, a) => `Un cliente acaba de renovar su suscripción a ${p}${amt("es", a)}.` },
    de: { title: "Verlängerung", body: (p, a) => `Ein Kunde hat gerade sein Abo ${p}${amt("de", a)} verlängert.` },
    pt: { title: "Renovação", body: (p, a) => `Um cliente acabou de renovar a assinatura de ${p}${amt("pt", a)}.` },
    ja: { title: "更新", body: (p, a) => `お客様が ${p} を更新しました${amt("ja", a)}。` } },
  CANCELLATION: {
    es: { title: "Cancelación", body: p => `Un cliente acaba de cancelar su suscripción a ${p}.` },
    de: { title: "Kündigung", body: p => `Ein Kunde hat gerade sein Abo ${p} gekündigt.` },
    pt: { title: "Cancelamento", body: p => `Um cliente acabou de cancelar a assinatura de ${p}.` },
    ja: { title: "解約", body: p => `お客様が ${p} を解約しました。` } },
  NON_RENEWING_PURCHASE: {
    es: { title: "Compra", body: (p, a) => `Un cliente acaba de comprar ${p}${amt("es", a)}.` },
    de: { title: "Kauf", body: (p, a) => `Ein Kunde hat gerade ${p}${amt("de", a)} gekauft.` },
    pt: { title: "Compra", body: (p, a) => `Um cliente acabou de comprar ${p}${amt("pt", a)}.` },
    ja: { title: "購入", body: (p, a) => `お客様が ${p} を購入しました${amt("ja", a)}。` } },
  BILLING_ISSUE: {
    es: { title: "Problema de pago", body: p => `Un cliente tiene un problema de pago en ${p}.` },
    de: { title: "Zahlungsproblem", body: p => `Bei einem Kunden gibt es ein Zahlungsproblem mit ${p}.` },
    pt: { title: "Problema de pagamento", body: p => `Um cliente teve um problema de pagamento em ${p}.` },
    ja: { title: "支払いの問題", body: p => `${p} でお客様の支払いに問題が発生しました。` } },
  PRODUCT_CHANGE: {
    es: { title: "Cambio de plan", body: p => `Un cliente acaba de cambiar su suscripción a ${p}.` },
    de: { title: "Tarifwechsel", body: p => `Ein Kunde hat sein Abo gerade auf ${p} umgestellt.` },
    pt: { title: "Mudança de plano", body: p => `Um cliente acabou de mudar a assinatura para ${p}.` },
    ja: { title: "プラン変更", body: p => `お客様がサブスクリプションを ${p} に変更しました。` } },
  EXPIRATION: {
    es: { title: "Vencimiento", body: p => `La suscripción a ${p} de un cliente acaba de vencer.` },
    de: { title: "Abgelaufen", body: p => `Das Abo ${p} eines Kunden ist gerade abgelaufen.` },
    pt: { title: "Expiração", body: p => `A assinatura de ${p} de um cliente acabou de expirar.` },
    ja: { title: "期限切れ", body: p => `お客様の ${p} のサブスクリプションが期限切れになりました。` } },
  TRIAL_EXPIRATION: {
    es: { title: "Prueba vencida", body: p => `La prueba gratuita de ${p} de un cliente terminó sin compra.` },
    de: { title: "Testphase abgelaufen", body: p => `Die Testphase von ${p} eines Kunden ist ohne Kauf abgelaufen.` },
    pt: { title: "Teste expirado", body: p => `O teste grátis de ${p} de um cliente terminou sem compra.` },
    ja: { title: "トライアル終了", body: p => `お客様の ${p} の無料トライアルが購入なしで終了しました。` } },
  UNCANCELLATION: {
    es: { title: "Resuscripción", body: p => `Un cliente acaba de reactivar la renovación de ${p}.` },
    de: { title: "Erneut abonniert", body: p => `Ein Kunde hat die automatische Verlängerung von ${p} wieder aktiviert.` },
    pt: { title: "Reassinatura", body: p => `Um cliente acabou de reativar a renovação de ${p}.` },
    ja: { title: "再登録", body: p => `お客様が ${p} の自動更新を再開しました。` } },
  BILLING_RECOVERED: {
    es: { title: "Pago recuperado", body: p => `El pago de un cliente por ${p} acaba de pasar.` },
    de: { title: "Zahlung nachgeholt", body: p => `Die Zahlung eines Kunden für ${p} ist gerade durchgegangen.` },
    pt: { title: "Pagamento recuperado", body: p => `O pagamento de um cliente por ${p} acabou de ser aprovado.` },
    ja: { title: "支払い回復", body: p => `${p} のお客様の支払いが完了しました。` } },
  REFUND: {
    es: { title: "Reembolso", body: (p, a) => `Un cliente acaba de recibir un reembolso${a ? ` de ${a}` : ""} por ${p}.` },
    de: { title: "Erstattung", body: (p, a) => `Ein Kunde hat gerade eine Erstattung${a ? ` von ${a}` : ""} für ${p} erhalten.` },
    pt: { title: "Reembolso", body: (p, a) => `Um cliente acabou de ser reembolsado${a ? ` em ${a}` : ""} por ${p}.` },
    ja: { title: "返金", body: (p, a) => `${p} のお客様に返金されました${a ? `(${a})` : ""}。` } },
  REFUND_REQUESTED: {
    es: { title: "Solicitud de reembolso", body: p => `Un cliente acaba de pedir un reembolso por ${p}.` },
    de: { title: "Erstattungsanfrage", body: p => `Ein Kunde hat gerade eine Erstattung für ${p} angefragt.` },
    pt: { title: "Pedido de reembolso", body: p => `Um cliente acabou de pedir reembolso por ${p}.` },
    ja: { title: "返金リクエスト", body: p => `お客様が ${p} の返金をリクエストしました。` } },
  REFUND_DECLINED: {
    es: { title: "Reembolso rechazado", body: p => `Apple acaba de rechazar una solicitud de reembolso por ${p}.` },
    de: { title: "Erstattung abgelehnt", body: p => `Apple hat gerade eine Erstattungsanfrage für ${p} abgelehnt.` },
    pt: { title: "Reembolso recusado", body: p => `A Apple acabou de recusar um pedido de reembolso por ${p}.` },
    ja: { title: "返金却下", body: p => `Appleが ${p} の返金リクエストを却下しました。` } },
  REFUND_REVERSED: {
    es: { title: "Reembolso anulado", body: p => `Un reembolso por ${p} acaba de anularse.` },
    de: { title: "Erstattung rückgängig", body: p => `Eine Erstattung für ${p} wurde gerade rückgängig gemacht.` },
    pt: { title: "Reembolso revertido", body: p => `Um reembolso de ${p} acabou de ser revertido.` },
    ja: { title: "返金取り消し", body: p => `${p} の返金が取り消されました。` } },
  REVOKED: {
    es: { title: "Acceso revocado", body: p => `Un cliente acaba de perder el acceso a ${p}.` },
    de: { title: "Zugriff entzogen", body: p => `Ein Kunde hat gerade den Zugriff auf ${p} verloren.` },
    pt: { title: "Acesso revogado", body: p => `Um cliente acabou de perder o acesso a ${p}.` },
    ja: { title: "アクセス取り消し", body: p => `お客様の ${p} へのアクセスが取り消されました。` } },
  PAUSED: {
    es: { title: "Suscripción en pausa", body: p => `Un cliente acaba de pausar su suscripción a ${p}.` },
    de: { title: "Abo pausiert", body: p => `Ein Kunde hat gerade sein Abo ${p} pausiert.` },
    pt: { title: "Assinatura pausada", body: p => `Um cliente acabou de pausar a assinatura de ${p}.` },
    ja: { title: "一時停止", body: p => `お客様が ${p} のサブスクリプションを一時停止しました。` } },
  TEST: {
    es: { title: "Notificación de prueba", body: () => "Las notificaciones funcionan." },
    de: { title: "Testbenachrichtigung", body: () => "Benachrichtigungen funktionieren." },
    pt: { title: "Notificação de teste", body: () => "As notificações estão funcionando." },
    ja: { title: "テスト通知", body: () => "通知は正常に動作しています。" } },
};
for (const [k, v] of Object.entries(RC_MORE)) if (RC_EVENTS[k]) Object.assign(RC_EVENTS[k], v);
