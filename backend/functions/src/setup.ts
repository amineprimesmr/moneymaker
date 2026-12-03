// Configuration pilotée par l'agent : dépôt de clés à usage unique (le contenu du fichier ne passe jamais
// par la conversation), test de chaque clé auprès du service concerné, et vérification complète.
import { AppStoreServerAPIClient, Environment, APIException } from "@apple/app-store-server-library";
import { Timestamp } from "firebase-admin/firestore";
import { createPrivateKey, randomBytes } from "crypto";
import { HttpError } from "./engine";
import { db, sha256 } from "./store";

export type AppleKey = { issuerId: string; keyId: string; privateKey: string };
export const KEY_KINDS = ["app_store", "in_app_purchase", "google_play", "stripe", "posthog"] as const;
export type KeyKindName = (typeof KEY_KINDS)[number];
const FILE_KINDS: KeyKindName[] = ["app_store", "in_app_purchase", "google_play"];
const UPLOAD_TTL_MS = 30 * 60_000;
const MAX_ATTEMPTS = 10;
export const MAX_KEY_BYTES = 64 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Contrôle la forme de la clé avant tout appel à Apple : l'erreur dit quoi corriger. */
export function assertAppleKey(k: AppleKey) {
  if (!UUID.test(k.issuerId)) throw new HttpError(400, "invalid_issuer_id", "L'Issuer ID est absent ou mal recopié (App Store Connect › Utilisateurs et accès › Intégrations, en haut de la page)");
  if (!/^[A-Z0-9]{8,14}$/.test(k.keyId)) throw new HttpError(400, "invalid_key_id", "Le Key ID est absent : garde le nom d'origine du fichier téléchargé chez Apple, ou donne le Key ID");
  try {
    const key = createPrivateKey(k.privateKey);
    if (key.asymmetricKeyType !== "ec") throw new Error();
  } catch { throw new HttpError(400, "invalid_private_key", "Ce fichier n'est pas une clé Apple .p8 valide"); }
}

export interface IapCheck { environment: "Production" | "Sandbox"; testToken: string | null; notificationUrlMissing: boolean }

/** Teste la clé d'achats intégrés : Apple doit accepter d'envoyer une notification de test (production, sinon sandbox). */
export async function verifyIapKey(k: AppleKey, bundleId: string | undefined,
  makeClient = (env: Environment) => new AppStoreServerAPIClient(k.privateKey, k.keyId, k.issuerId, bundleId!, env)): Promise<IapCheck> {
  assertAppleKey(k);
  if (!bundleId) throw new HttpError(400, "apple_not_configured", "Connecte d'abord App Store Connect : MoneyMaker doit savoir quelle app cette clé concerne");
  let last: unknown;
  for (const env of [Environment.PRODUCTION, Environment.SANDBOX]) {
    const environment = env === Environment.PRODUCTION ? "Production" as const : "Sandbox" as const;
    try {
      const r = await makeClient(env).requestTestNotification();
      return { environment, testToken: r.testNotificationToken ?? null, notificationUrlMissing: false };
    } catch (e) {
      // 4040007 : clé acceptée, mais aucune URL de notification enregistrée dans cet environnement.
      if (e instanceof APIException && Number(e.apiError) === 4040007) return { environment, testToken: null, notificationUrlMissing: true };
      last = e;
      // Panne ou limite d'Apple : on ne conclut rien sur la clé.
      if (!(e instanceof APIException) || e.httpStatusCode === 429 || e.httpStatusCode >= 500) break;
    }
  }
  if (last instanceof APIException && last.httpStatusCode === 401)
    throw new HttpError(400, "apple_key_rejected", "Apple refuse cette clé. Vérifie que c'est bien une clé « Achats intégrés » (fichier SubscriptionKey_….p8), que l'Issuer ID est le bon, qu'elle n'a pas été révoquée et qu'elle vient du compte Apple qui possède l'app");
  if (last instanceof APIException && last.httpStatusCode < 500 && last.httpStatusCode !== 429)
    throw new HttpError(400, "apple_key_rejected", `Apple refuse cette clé pour cette app (erreur ${last.apiError ?? last.httpStatusCode})`);
  throw new HttpError(502, "apple_unavailable", "Apple ne répond pas, réessaie dans quelques minutes : rien n'a été enregistré");
}

/** Attend le résultat de la notification de test (jusqu'à ~8 s). null = Apple n'a pas encore essayé. */
export async function testNotificationResult(k: AppleKey, bundleId: string, check: IapCheck): Promise<string | null> {
  if (!check.testToken) return null;
  const client = new AppStoreServerAPIClient(k.privateKey, k.keyId, k.issuerId, bundleId, check.environment === "Production" ? Environment.PRODUCTION : Environment.SANDBOX);
  for (let i = 0; i < 4; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const s = await client.getTestNotificationStatus(check.testToken).catch(() => null);
    const a = s?.sendAttempts?.[0]?.sendAttemptResult;
    if (a) return String(a);
  }
  return null;
}

// ── Dépôt à usage unique ─────────────────────────────────────────────────

export interface KeyUpload { projectId: string; projectName: string; actor: string; kind: KeyKindName; options: Record<string, unknown>; used: boolean; attempts: number; expiresAt: Timestamp }
const uploads = () => db.collection("keyUploads");

export function sanitizeUpload(body: any): { kind: KeyKindName; options: Record<string, unknown> } {
  if (!KEY_KINDS.includes(body?.kind)) throw new HttpError(400, "invalid_kind", `kind : ${KEY_KINDS.join(", ")}`);
  const options: Record<string, unknown> = {};
  for (const f of ["issuerId", "keyId", "appAppleId", "bundleId", "packageName", "host", "posthogProjectId"]) {
    const v = body[f];
    if (v !== undefined && v !== null && v !== "") options[f] = String(v).trim().slice(0, 200);
  }
  if (typeof body.setNotificationUrl === "boolean") options.setNotificationUrl = body.setNotificationUrl;
  if (body.filter && typeof body.filter === "object") options.filter = { property: String(body.filter.property ?? ""), value: String(body.filter.value ?? "") };
  if (body.kind === "posthog" && !/^\d{1,12}$/.test(String(options.posthogProjectId ?? ""))) throw new HttpError(400, "invalid_project_id", "L'identifiant du projet PostHog est un nombre");
  return { kind: body.kind, options };
}

export async function createUpload(project: { id: string; name: string }, actor: string, body: any, base: string) {
  const { kind, options } = sanitizeUpload(body);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + UPLOAD_TTL_MS;
  await uploads().doc(sha256(token)).set({ projectId: project.id, projectName: project.name, actor, kind, options, used: false, attempts: 0, expiresAt: Timestamp.fromMillis(expiresAt) } satisfies KeyUpload);
  const url = `${base}/v1/setup/upload/${token}`;
  return { kind, url, expiresAt,
    command: FILE_KINDS.includes(kind) ? `curl -sS -F file=@"<CHEMIN_DU_FICHIER>" ${url}` : null,
    where: KEY_GUIDE[kind],
    note: "Ne lis pas le fichier et ne copie pas son contenu : la commande l'envoie directement. Sans terminal, donne le lien à l'utilisateur (page de dépôt). Lien valable 30 minutes, utilisable une seule fois." };
}

export const KEY_GUIDE: Record<KeyKindName, { page: string; steps: string; file: string }> = {
  app_store: { page: "https://appstoreconnect.apple.com/access/integrations/api", file: "AuthKey_XXXXXXXXXX.p8",
    steps: "Utilisateurs et accès › Intégrations › API App Store Connect › Clés d'équipe › + › rôle « App Manager » › télécharger (une seule fois). Copier aussi l'Issuer ID en haut de la page." },
  in_app_purchase: { page: "https://appstoreconnect.apple.com/access/integrations/api/subs", file: "SubscriptionKey_XXXXXXXXXX.p8",
    steps: "Utilisateurs et accès › Intégrations › Achats intégrés › + › télécharger (une seule fois). L'Issuer ID est le même que pour la clé API App Store Connect." },
  google_play: { page: "https://play.google.com/console", file: "compte-de-service.json",
    steps: "Compte de service Google Cloud, invité dans Play Console avec « Voir les données financières » et « Gérer les commandes »." },
  stripe: { page: "https://dashboard.stripe.com/apikeys", file: "clé rk_…", steps: "Créer une clé restreinte (droits listés dans https://usemoneymaker.com/setup.md)." },
  posthog: { page: "https://eu.posthog.com/settings/user-api-keys", file: "clé phx_…", steps: "Créer une clé personnelle avec les droits query:read et project:read." },
};

export async function readUpload(token: string): Promise<KeyUpload> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(404, "upload_not_found", "Lien de dépôt inconnu");
  const u = (await uploads().doc(sha256(token)).get()).data() as KeyUpload | undefined;
  if (!u) throw new HttpError(404, "upload_not_found", "Lien de dépôt inconnu");
  if (u.used) throw new HttpError(410, "upload_used", "Ce lien a déjà servi : demande un nouveau lien");
  if (u.expiresAt.toMillis() <= Date.now() || u.attempts >= MAX_ATTEMPTS) throw new HttpError(410, "upload_expired", "Ce lien a expiré : demande un nouveau lien");
  return u;
}

/** Compte l'essai et réserve le lien ; release() le rouvre si la clé est refusée (nouvel essai possible). */
export async function claimUpload(token: string) {
  await readUpload(token);
  const ref = uploads().doc(sha256(token));
  const upload = await db.runTransaction(async tx => {
    const u = (await tx.get(ref)).data() as KeyUpload | undefined;
    if (!u || u.used || u.attempts >= MAX_ATTEMPTS || u.expiresAt.toMillis() <= Date.now()) throw new HttpError(410, "upload_used", "Ce lien a déjà servi : demande un nouveau lien");
    tx.update(ref, { used: true, attempts: u.attempts + 1 });
    return u;
  });
  return { upload, release: () => ref.update({ used: false }) };
}

/** Extrait le secret d'un envoi multipart, brut ou JSON, sans jamais le journaliser. */
export function parseKeyFile(raw: Buffer, kind: KeyKindName): { secret: string; keyId?: string; issuerId?: string; fileName?: string } {
  if (!raw?.length) throw new HttpError(400, "empty_file", "Le fichier est vide ou n'a pas été envoyé");
  if (raw.length > MAX_KEY_BYTES) throw new HttpError(413, "file_too_large", "Fichier trop gros pour une clé");
  const s = raw.toString("utf8");
  const fileName = /filename="([^"\r\n]{1,200})"/.exec(s)?.[1];
  const field = (n: string) => new RegExp(`name="${n}"\\r?\\n(?:[^\\r\\n]+\\r?\\n)*\\r?\\n([^\\r\\n]{1,200})`).exec(s)?.[1]?.trim();
  const keyId = field("keyId") || /(?:SubscriptionKey|AuthKey|ApiKey)_([A-Z0-9]{8,14})/.exec(fileName ?? "")?.[1];
  const issuerId = field("issuerId");
  if (kind === "in_app_purchase" && /^AuthKey_/.test(fileName ?? "")) throw new HttpError(400, "wrong_key_kind", "C'est la clé App Store Connect (AuthKey). Ici il faut la clé « Achats intégrés », dont le fichier s'appelle SubscriptionKey_….p8");
  if (kind === "app_store" && /^SubscriptionKey_/.test(fileName ?? "")) throw new HttpError(400, "wrong_key_kind", "C'est la clé « Achats intégrés » (SubscriptionKey). Ici il faut la clé API App Store Connect, dont le fichier s'appelle AuthKey_….p8");
  if (kind === "app_store" || kind === "in_app_purchase") {
    const pem = /-----BEGIN PRIVATE KEY-----[A-Za-z0-9+/=\s]+-----END PRIVATE KEY-----/.exec(s)?.[0];
    if (!pem) throw new HttpError(400, "invalid_private_key", "Ce fichier n'est pas une clé Apple .p8 valide");
    return { secret: pem + "\n", keyId, issuerId, fileName };
  }
  if (kind === "google_play") {
    const json = s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1);
    try { const o = JSON.parse(json); if (!o.client_email || !o.private_key) throw new Error(); }
    catch { throw new HttpError(400, "invalid_service_account", "Le JSON du compte de service Google est illisible"); }
    return { secret: json, fileName };
  }
  const key = (kind === "stripe" ? /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]+/ : /\bphx_[A-Za-z0-9]{20,}/).exec(s)?.[0];
  if (!key) throw new HttpError(400, "invalid_key", kind === "stripe" ? "La clé Stripe commence par rk_ ou sk_" : "La clé personnelle PostHog commence par phx_");
  return { secret: key };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** Page de dépôt, pour un agent sans terminal : aucun script externe, rien n'est gardé dans le navigateur. */
export function uploadPage(u: KeyUpload, lang: "fr" | "en", nonce: string): string {
  const L = lang === "fr"
    ? { title: "Déposer une clé", for: "pour", send: "Envoyer", ok: "Clé vérifiée et enregistrée. Tu peux revenir à ton agent.", wait: "Vérification…", net: "Envoi impossible, réessaie.", safe: "Le fichier part directement chez MoneyMaker, chiffré. Il n'apparaît jamais dans ta conversation.", get: "Où la trouver" }
    : { title: "Upload a key", for: "for", send: "Send", ok: "Key verified and saved. You can go back to your agent.", wait: "Checking…", net: "Upload failed, try again.", safe: "The file goes straight to MoneyMaker, encrypted. It never appears in your conversation.", get: "Where to find it" };
  const names: Record<KeyKindName, [string, string]> = { app_store: ["Clé API App Store Connect", "App Store Connect API key"], in_app_purchase: ["Clé Achats intégrés", "In-App Purchase key"], google_play: ["Compte de service Google Play", "Google Play service account"], stripe: ["Clé Stripe", "Stripe key"], posthog: ["Clé PostHog", "PostHog key"] };
  const g = KEY_GUIDE[u.kind], apple = u.kind === "app_store" || u.kind === "in_app_purchase", file = FILE_KINDS.includes(u.kind);
  const input = file ? `<input type="file" name="file" required accept=".p8,.json">` : `<input type="password" name="key" required autocomplete="off" placeholder="${escapeHtml(g.file)}">`;
  const extra = apple && !u.options.issuerId ? `<input name="issuerId" autocomplete="off" placeholder="Issuer ID">` : "";
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${L.title} · MoneyMaker</title>
<style nonce="${nonce}">body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#f5f5f5;font:16px/1.5 -apple-system,system-ui,sans-serif}main{width:min(420px,calc(100vw - 48px));padding:32px 0}h1{font-size:24px;margin:0 0 4px}p{color:#a5a5aa;margin:0 0 20px}form{display:grid;gap:12px}input,button{font:inherit;padding:14px 16px;border-radius:14px;border:1px solid #2a2a2e;background:#161618;color:inherit;min-width:0}button{background:#fff;color:#000;border:0;font-weight:600;cursor:pointer}button:disabled{opacity:.5}a{color:inherit}#m{min-height:24px;margin-top:16px;color:#f5f5f5}small{color:#77777c;display:block;margin-top:16px}</style>
<main><h1>${names[u.kind][lang === "fr" ? 0 : 1]}</h1><p>${L.for} ${escapeHtml(u.projectName)} · <a href="${g.page}" target="_blank" rel="noopener noreferrer">${L.get}</a></p>
<form>${input}${extra}<button>${L.send}</button></form><div id="m" role="status"></div><small>${L.safe}</small></main>
<script nonce="${nonce}">const f=document.querySelector("form"),m=document.getElementById("m"),b=f.querySelector("button");f.onsubmit=async e=>{e.preventDefault();b.disabled=true;m.textContent=${JSON.stringify(L.wait)};try{const r=await fetch(location.pathname,{method:"POST",body:new FormData(f)});const j=await r.json();if(r.ok){m.textContent=${JSON.stringify(L.ok)};f.remove()}else{m.textContent=j.message||j.error;b.disabled=false}}catch{m.textContent=${JSON.stringify(L.net)};b.disabled=false}}</script></html>`;
}

// ── Vérification complète ────────────────────────────────────────────────

export interface SetupCheck { id: string; ok: boolean; required: boolean; title: string; titleEn: string; fix: string | null; fixEn: string | null }
export const check = (id: string, required: boolean, ok: boolean, title: [string, string], fix: [string, string] | null): SetupCheck =>
  ({ id, ok, required, title: title[0], titleEn: title[1], fix: ok ? null : fix?.[0] ?? null, fixEn: ok ? null : fix?.[1] ?? null });

export function summarize(checks: SetupCheck[]) {
  const missing = checks.filter(c => c.required && !c.ok);
  return { complete: missing.length === 0, missing: missing.map(c => c.id), next: missing[0] ?? null, checks };
}
