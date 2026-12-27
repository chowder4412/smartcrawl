import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import { isIPPrivate } from "../../../lib/privateTarget";
import { z } from "zod";

export function publicIdentity(privateKey: KeyObject) {
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("Invalid signing key");
  const { x } = createPublicKey(privateKey).export({ format: "jwk" });
  if (!x) throw new Error("Missing public key");
  const jwk = { crv: "Ed25519", kty: "OKP", x };
  return { ...jwk, kid: createHash("sha256").update(JSON.stringify(jwk)).digest("base64url") };
}
type PublicIdentity = ReturnType<typeof publicIdentity>;
const directory = z.object({
  keys: z
    .array(
      z.object({
        kty: z.string(),
        crv: z.string().optional(),
        x: z.string().optional(),
        kid: z.string().optional(),
      }),
    )
    .max(100),
});

// Support the two covered components in either order. Only accept canonical
// inputs that can be reproduced byte for byte from this HTTPS response.
function validSignature(
  host: string,
  pub: PublicIdentity,
  h: IncomingHttpHeaders,
  digest: string,
  at: number,
) {
  const labels = String(h.signature ?? "")
    .split(",")
    .map((x) => x.trim());
  for (const field of String(h["signature-input"] ?? "").split(",")) {
    const match =
      /^([a-z][\w.-]*)=(\("[^)]{1,100}\))((?:;[a-z]+=(?:"[a-zA-Z0-9_.:-]+"|\d+))+)$/u.exec(
        field.trim(),
      );
    if (!match) continue;
    const [, label, covered, params] = match;
    const authority = '"@authority";req',
      content = '"content-digest"';
    if (
      covered !== "(" + authority + " " + content + ")" &&
      covered !== "(" + content + " " + authority + ")"
    )
      continue;
    const pairs = params
      .slice(1)
      .split(";")
      .map((p) => p.split("="));
    const attributes = Object.fromEntries(pairs);
    if (new Set(pairs.map((p) => p[0])).size !== pairs.length) continue;
    if (
      attributes.keyid !== JSON.stringify(pub.kid) ||
      (attributes.alg && attributes.alg !== '"ed25519"')
    )
      continue;
    if (!(Number(attributes.created) <= at && Number(attributes.expires) > at)) continue;
    const signatures = labels.filter((s) => s.startsWith(label + "=:") && s.endsWith(":"));
    if (signatures.length !== 1) continue;
    const sig = Buffer.from(signatures[0].slice(label.length + 2, -1), "base64");
    if (sig.length !== 64) continue;
    const components = covered
      .slice(1, -1)
      .split(" ")
      .map((id) => id + ": " + (id === authority ? host : digest));
    const base = components.concat('"@signature-params": ' + covered + params).join("\n");
    if (verify(null, Buffer.from(base), createPublicKey({ format: "jwk", key: pub }), sig))
      return true;
  }
  return false;
}
export function verifyDirectory(
  host: string,
  pub: PublicIdentity,
  headers: IncomingHttpHeaders,
  body: Buffer,
  at = Math.floor(Date.now() / 1000),
) {
  const digest = "sha-256=:" + createHash("sha256").update(body).digest("base64") + ":";
  const digestValid = headers["content-digest"] === digest;
  const keyFound = directory
    .parse(JSON.parse(body.toString("utf8")))
    .keys.some(
      (k) =>
        k.kty === pub.kty && k.crv === pub.crv && k.x === pub.x && (!k.kid || k.kid === pub.kid),
    );
  const signatureValid = digestValid && validSignature(host, pub, headers, digest, at);
  return { ok: keyFound && digestValid && signatureValid, keyFound, digestValid, signatureValid };
}
export async function checkDirectory(origin: string, pub: PublicIdentity) {
  const directoryUrl = origin + "/.well-known/http-message-signatures-directory";
  const host = new URL(origin).hostname;
  const signal = AbortSignal.timeout(6000);
  let statusCode: number | undefined;
  try {
    const addresses = await Promise.race([
      lookup(host, { all: true }),
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
      ),
    ]);
    if (!addresses.length || addresses.some((a) => isIPPrivate(a.address)))
      throw new Error("Unsafe address");
    const { headers, body } = await new Promise<{ headers: IncomingHttpHeaders; body: Buffer }>(
      (resolve, reject) => {
        // Connect directly to the checked address. Keep the original SNI and Host.
        const req = request(
          {
            hostname: addresses[0].address,
            servername: host,
            headers: { host },
            agent: false,
            path: new URL(directoryUrl).pathname,
            signal,
          },
          (res) => {
            statusCode = res.statusCode;
            if (statusCode !== 200) {
              res.destroy();
              reject(new Error("Directory HTTP error"));
              return;
            }
            const chunks: Buffer[] = [];
            let bytes = 0;
            res.on("error", reject);
            res.on("data", (chunk: Buffer) => {
              bytes += chunk.length;
              if (bytes > 65536) res.destroy(new Error("Directory too large"));
              else chunks.push(chunk);
            });
            res.on("end", () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
          },
        );
        req.on("error", reject);
        req.end();
      },
    );
    const result = verifyDirectory(host, pub, headers, body);
    return {
      ...result,
      directoryUrl,
      statusCode,
      error: result.ok ? undefined : "Directory verification failed",
    };
  } catch {
    return {
      ok: false,
      directoryUrl,
      statusCode,
      keyFound: false,
      digestValid: false,
      signatureValid: false,
      error: "Directory unavailable or malformed",
    };
  }
}
