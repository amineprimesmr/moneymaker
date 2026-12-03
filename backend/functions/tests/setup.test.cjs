const test = require("node:test"), assert = require("node:assert/strict");
const { generateKeyPairSync } = require("node:crypto");
const { APIException } = require("@apple/app-store-server-library");
const S = require("../lib/setup");
const pem = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" });
const key = { issuerId: "57246542-96fe-1a63-e053-0824d011072a", keyId: "ABCDE12345", privateKey: pem };
const client = (...outs) => { let i = 0; return () => ({ requestTestNotification: async () => { const o = outs[i++]; if (o instanceof Error) throw o; return o; } }); };
const code = c => e => e.code === c;

test("IAP key: production, sandbox fallback, missing URL, rejection, outage", async () => {
  assert.equal((await S.verifyIapKey(key, "a.b", client({ testNotificationToken: "t" }))).environment, "Production");
  assert.equal((await S.verifyIapKey(key, "a.b", client(new APIException(401), { testNotificationToken: "t" }))).environment, "Sandbox");
  assert.equal((await S.verifyIapKey(key, "a.b", client(new APIException(404, 4040007)))).notificationUrlMissing, true);
  await assert.rejects(S.verifyIapKey(key, "a.b", client(new APIException(401), new APIException(401))), code("apple_key_rejected"));
  await assert.rejects(S.verifyIapKey(key, "a.b", client(new APIException(500))), code("apple_unavailable"));
  await assert.rejects(S.verifyIapKey(key, "a.b", client(new Error("net"))), code("apple_unavailable"));
  await assert.rejects(S.verifyIapKey(key, undefined, client({})), code("apple_not_configured"));
  await assert.rejects(S.verifyIapKey({ ...key, issuerId: "x" }, "a.b"), code("invalid_issuer_id"));
  await assert.rejects(S.verifyIapKey({ ...key, privateKey: "-----BEGIN PRIVATE KEY-----\nzz\n-----END PRIVATE KEY-----" }, "a.b"), code("invalid_private_key"));
});

test("key file: multipart, mix-ups, fields", () => {
  const form = name => Buffer.from(`--x\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n${pem}\r\n--x\r\nContent-Disposition: form-data; name="issuerId"\r\n\r\n${key.issuerId}\r\n--x--`);
  const r = S.parseKeyFile(form("SubscriptionKey_ABCDE12345.p8"), "in_app_purchase");
  assert.equal(r.keyId, "ABCDE12345"); assert.equal(r.issuerId, key.issuerId); assert.equal(r.secret.trim(), pem.trim());
  assert.throws(() => S.parseKeyFile(form("AuthKey_ABCDE12345.p8"), "in_app_purchase"), code("wrong_key_kind"));
  assert.throws(() => S.parseKeyFile(form("SubscriptionKey_ABCDE12345.p8"), "app_store"), code("wrong_key_kind"));
  assert.throws(() => S.parseKeyFile(Buffer.alloc(0), "app_store"), code("empty_file"));
  assert.throws(() => S.parseKeyFile(Buffer.from("bonjour"), "app_store"), code("invalid_private_key"));
  assert.throws(() => S.parseKeyFile(Buffer.alloc(70000, "a"), "app_store"), code("file_too_large"));
});

test("notification URL: fills empty ones, never steals another server's", () => {
  const { notificationAttributes: n } = require("../lib/connect");
  assert.equal(Object.keys(n({}, "me")).length, 4);
  assert.deepEqual(n({ subscriptionStatusUrl: "other", subscriptionStatusUrlForSandbox: "other" }, "me"), {});
  assert.deepEqual(Object.keys(n({ subscriptionStatusUrl: "other" }, "me")), ["subscriptionStatusUrlForSandbox", "subscriptionStatusUrlVersionForSandbox"]);
  assert.equal(Object.keys(n({ subscriptionStatusUrl: "other", subscriptionStatusUrlForSandbox: "o" }, "me", true)).length, 4);
  assert.deepEqual(n({ subscriptionStatusUrl: "me", subscriptionStatusUrlVersion: "V2", subscriptionStatusUrlForSandbox: "me", subscriptionStatusUrlVersionForSandbox: "V2" }, "me"), {});
});

test("setup is complete only when every required check passes; page escapes names", () => {
  const ok = S.check("a", true, true, ["a", "a"], null), ko = S.check("b", true, false, ["b", "b"], ["f", "f"]), opt = S.check("c", false, false, ["c", "c"], ["f", "f"]);
  assert.equal(S.summarize([ok, opt]).complete, true);
  assert.deepEqual(S.summarize([ok, ko]).missing, ["b"]);
  const html = S.uploadPage({ projectName: "<script>x", kind: "in_app_purchase", options: {} }, "fr", "n");
  assert.ok(!html.includes("<script>x")); assert.ok(html.includes("issuerId"));
});

test("PostHog filter is sanitised", () => {
  const { appCondition, sanitizePosthog } = require("../lib/posthog");
  assert.equal(appCondition({ filter: { property: "app", value: "V2" } }), "properties.app = 'V2'");
  assert.throws(() => appCondition({ filter: { property: "app", value: "x' OR 1=1" } }));
  assert.throws(() => appCondition({ filter: { property: "a b", value: "x" } }));
  const prev = { host: "https://eu.posthog.com", projectId: "1", events: {}, filter: { property: "app", value: "V2" } };
  assert.deepEqual(sanitizePosthog({}, prev).config.filter, prev.filter);
  assert.equal(sanitizePosthog({ filter: null }, prev).config.filter, undefined);
});
