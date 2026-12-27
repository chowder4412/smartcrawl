import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { verifyDirectory, publicIdentity } from "../platform/directory";
it("validates the digest, request authority, expiry and signature over a directory", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pub = publicIdentity(privateKey);
  const body = Buffer.from(JSON.stringify({ keys: [pub] }));
  const digest =
    "sha-256=:" + createHash("sha256").update(body).digest("base64") + ":";
  const params =
    '("@authority";req "content-digest");created=100;expires=200;keyid="' +
    pub.kid +
    '";alg="ed25519"';
  const value = Buffer.from(
    '"@authority";req: example.org\n"content-digest": ' +
      digest +
      '\n"@signature-params": ' +
      params,
  );
  const headers = {
    "signature-input": "a=" + params,
    "content-digest": digest,
    signature: "a=:" + sign(null, value, privateKey).toString("base64") + ":",
  };
  expect(verifyDirectory("example.org", pub, headers, body, 150).ok).toBe(true);
  expect(verifyDirectory("example.org", pub, headers, body, 210).ok).toBe(
    false,
  );
  expect(verifyDirectory("other.example", pub, headers, body, 150).ok).toBe(
    false,
  );
  expect(
    verifyDirectory(
      "example.org",
      pub,
      headers,
      Buffer.concat([body, Buffer.from(" ")]),
      150,
    ).digestValid,
  ).toBe(false);
});
