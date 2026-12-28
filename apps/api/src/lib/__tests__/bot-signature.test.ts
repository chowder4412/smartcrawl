import { generateKeyPairSync } from "node:crypto";
import { httpbis, createVerifier } from "http-message-signatures";
import { signBotGet } from "../bot-signature";
import { redactLogValue } from "../log-redaction";

it("verifies GET authority and agent, refuses changes, expiry and replaced keys", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const url = new URL("https://one.example:8443/foo?a=1");
  const identity = {
    signatureAgent: "https://agent.example",
    userAgent: "ExampleBot",
  };
  const sign = (now = Date.now()) =>
    signBotGet(url, identity, privateKey, "test-id", now);
  const headers = await sign();
  const accept = async (
    headers: Record<string, string>,
    dest = url,
    key = publicKey,
  ) =>
    httpbis
      .verifyMessage(
        {
          keyLookup: async p =>
            p.keyid === "test-id" && p.tag === "web-bot-auth"
              ? { verify: createVerifier(key, "ed25519") }
              : null,
          requiredFields: ["@authority", "signature-agent"],
          requiredParams: ["created", "expires", "nonce", "keyid", "tag"],
        },
        { url: dest, method: "GET", headers },
      )
      .catch(() => false);
  expect(await accept(headers)).toBe(true);
  expect(await accept(headers, new URL("https://two.example/"))).toBeFalsy();
  expect(
    await accept({
      ...headers,
      "signature-agent": '"https://elsewhere.example"',
    }),
  ).toBeFalsy();
  expect(await accept(await sign(Date.now() - 600000))).toBeFalsy();
  expect(
    await accept(headers, url, generateKeyPairSync("ed25519").publicKey),
  ).toBeFalsy();
  expect(await sign()).not.toEqual(headers);
  await expect(
    signBotGet(new URL("http://one.example/"), identity, privateKey, "test-id"),
  ).rejects.toThrow();
});
it("removes signed headers, credentials and query strings from logs", () => {
  const data = {
    headers: { Signature: "sensitive" },
    COOKIE: "sensitive",
    url: "https://user:sensitive@one.example/?key=sensitive",
    message: "GET https://a.example/foo?q=sensitive Bearer sensitive",
    privateKey: "sensitive",
  };
  expect(JSON.stringify(data, redactLogValue)).not.toContain("sensitive");
});
