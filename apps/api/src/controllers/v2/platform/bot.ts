import { signBotGet } from "../../../lib/bot-signature";
import { createPrivateKey } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { isPrivateTargetUrl } from "../../../lib/privateTarget";
import { endpoint, Failure, key, db, absent, now } from "./http";
import { checkDirectory, publicIdentity } from "./directory";
import { seal, unseal } from "./secrets";
const fields = z.strictObject({
  enabled: z.boolean(),
  signatureAgent: z
    .url({ protocol: /^https$/ })
    .max(256)
    .refine(x => {
      const u = new URL(x);
      return (
        x === u.origin &&
        !u.port &&
        !isIP(u.hostname) &&
        /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(u.hostname) &&
        !isPrivateTargetUrl(u)
      );
    }),
  userAgent: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .regex(/^[\x20-\x7e]+$/),
  robotsUserAgent: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});
const input = fields.extend({
  privateKey: z.string().trim().min(1).max(4096).optional(),
});
const saved = fields.extend({ ciphertext: z.string(), updatedAt: z.string() });
const scope = (team: string) => key(team, "bot");
const blank = {
  configured: false,
  enabled: false,
  privateKeyConfigured: false,
};
function publicData(
  team: string,
  { ciphertext, ...data }: z.infer<typeof saved>,
) {
  const pem = unseal(scope(team), ciphertext);
  const publicJwk = publicIdentity(createPrivateKey(pem));
  return {
    ...data,
    configured: true,
    privateKeyConfigured: true,
    keyId: publicJwk.kid,
    publicJwk,
  };
}
async function current(team: string) {
  const raw = await db().get(scope(team));
  return raw ? saved.parse(JSON.parse(raw)) : undefined;
}
export const getBot = endpoint(async (_, team) => {
  const row = await current(team);
  return { success: true, data: row ? publicData(team, row) : blank };
});
export const putBot = endpoint(async (req, team) => {
  const { privateKey, ...data } = input.parse(req.body);
  if (
    !data.userAgent.toLowerCase().includes(data.robotsUserAgent.toLowerCase())
  )
    throw new Failure(400, "Include the robots token in the user agent");
  let ciphertext: string;
  if (privateKey) {
    const pem = privateKey.includes("-----BEGIN")
      ? privateKey
      : Buffer.from(privateKey, "base64").toString("utf8").trim();
    try {
      if (
        !pem.startsWith("-----BEGIN PRIVATE KEY-----") ||
        !pem.endsWith("-----END PRIVATE KEY-----")
      )
        throw new Error();
      publicIdentity(createPrivateKey(pem));
    } catch {
      throw new Failure(400, "Supply an Ed25519 PKCS#8 private key");
    }
    ciphertext = seal(scope(team), pem);
  } else {
    const existing = await current(team);
    if (!existing)
      throw new Failure(400, "Provide a private key for the initial setup");
    ciphertext = existing.ciphertext;
  }
  const row = { ...data, ciphertext, updatedAt: now() };
  const result = publicData(team, row);
  await db().set(scope(team), JSON.stringify(row));
  return { success: true, data: result };
});
export const deleteBot = endpoint(async (_, team) => {
  await db().del(scope(team));
  return { success: true, data: blank };
});
export const verifyBot = endpoint(async (_, team) => {
  const row = await current(team);
  if (!row) return absent();
  const data = publicData(team, row);
  return {
    success: true,
    data: await checkDirectory(data.signatureAgent, data.publicJwk),
  };
});

export async function verifySigningIdentity(team: string) {
  const row = await current(team);
  if (!row?.enabled)
    throw new Failure(
      403,
      "Enable Web Bot Auth before signing",
      "SIGNING_DISABLED",
    );
  const { publicJwk } = publicData(team, row);
  const result = await checkDirectory(row.signatureAgent, publicJwk);
  if (!result.ok)
    throw new Failure(
      403,
      "Directory verification failed",
      "UNVERIFIED_IDENTITY",
    );
  return {
    keyId: publicJwk.kid,
    version: row.updatedAt,
    origin: row.signatureAgent,
    validUntil: Date.now() + 60000,
  };
}

export async function signDestination(
  team: string,
  expected: Awaited<ReturnType<typeof verifySigningIdentity>>,
  url: URL,
) {
  const row = await current(team);
  if (
    !row?.enabled ||
    row.signatureAgent !== expected.origin ||
    row.updatedAt !== expected.version ||
    expected.validUntil <= Date.now()
  )
    throw new Error("Signing identity unavailable");
  const keyObject = createPrivateKey(unseal(scope(team), row.ciphertext));
  if (publicIdentity(keyObject).kid !== expected.keyId)
    throw new Error("Signing identity changed");
  return signBotGet(url, row, keyObject, expected.keyId);
}
