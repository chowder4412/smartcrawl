import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "../../../config";
import { Failure } from "./http";
const storageKey = () => {
  const value = config.SMARTCRAWL_STORAGE_KEY;
  if (!value || !/^[0-9a-f]{64}$/i.test(value))
    throw new Failure(503, "Configure a 32-byte storage key", "STORAGE_NOT_CONFIGURED");
  return Buffer.from(value, "hex");
};
export function seal(scope: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", storageKey(), iv);
  cipher.setAAD(Buffer.from(scope));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}
export function unseal(scope: string, encoded: string) {
  const data = Buffer.from(encoded, "base64");
  const cipher = createDecipheriv("aes-256-gcm", storageKey(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(scope));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
}
