import { randomBytes, type KeyObject } from "node:crypto";
import { httpbis, createSigner } from "http-message-signatures";

// The caller resolves the private key inside the worker after destination checks.
export async function signBotGet(
  url: URL,
  identity: { signatureAgent: string; userAgent: string },
  key: KeyObject,
  kid: string,
  now = Date.now(),
) {
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Signing requires HTTPS");
  const message = await httpbis.signMessage(
    {
      name: "sig2",
      key: createSigner(key, "ed25519", kid),
      fields: ["@authority", "signature-agent"],
      params: ["created", "keyid", "alg", "expires", "nonce", "tag"],
      paramValues: {
        created: new Date(now),
        expires: new Date(now + 60000),
        nonce: randomBytes(32).toString("base64"),
        tag: "web-bot-auth",
      },
    },
    {
      url: url.href,
      method: "GET",
      headers: {
        "signature-agent": JSON.stringify(identity.signatureAgent),
        "user-agent": identity.userAgent,
      },
    },
  );
  return Object.fromEntries(
    Object.entries(message.headers).map(([k, v]) => [
      k.toLowerCase(),
      String(v),
    ]),
  );
}
