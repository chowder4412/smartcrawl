import { describe, expect, it } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { buildAccess, parseTeams, validateDeployment } from "../access-control";
import type { Request } from "express";

const teamId = randomUUID();
const key = "sc-" + randomUUID();
const hash = createHash("sha256").update(key).digest("hex");
const teams = [{ teamId, keyHashes: [hash] }];
const dev = { HOST: "127.0.0.1", SMARTCRAWL_ALLOW_UNAUTHENTICATED: true };

describe("server access settings", () => {
  it("requires keys unless explicitly running on loopback", () => {
    expect(() => validateDeployment({ HOST: "localhost" })).toThrow(
      /KEYS_FILE/,
    );
    expect(() => validateDeployment(dev)).not.toThrow();
    for (const override of [
      { HOST: "0.0.0.0" },
      { IS_PRODUCTION: true },
      { ENV: "production" },
      { NODE_ENV: "production" },
      { SMARTCRAWL_API_KEYS_FILE: "file" },
    ]) {
      expect(() => validateDeployment({ ...dev, ...override })).toThrow();
    }
    for (const override of [
      { ALLOW_LOCAL_WEBHOOKS: true },
      { ADMIN_INTERNAL_PORT: 3005 },
      { BULL_AUTH_KEY_PATH_ROUTES: true },
      { BULL_AUTH_KEY: "weak" },
      { PARSE_UPLOAD_REF_SECRET: "weak" },
    ]) {
      expect(() =>
        validateDeployment({
          HOST: "0.0.0.0",
          IS_PRODUCTION: true,
          SMARTCRAWL_API_KEYS_FILE: "file",
          ...override,
        }),
      ).toThrow();
    }
  });
  it("rejects duplicate credentials, ambiguous teams and invalid limits without leaking the input", () => {
    for (const invalid of [
      [],
      [...teams, ...teams],
      [...teams, { teamId: randomUUID(), keyHashes: [hash] }],
      [{ teamId, keyHashes: [key] }],
      [{ ...teams[0], concurrency: 0 }],
      [{ ...teams[0], requestsPerMinute: 0 }],
    ]) {
      expect(() => parseTeams(JSON.stringify(invalid))).toThrow(
        "Invalid Smartcrawl key registry",
      );
    }
  });
  it("charges a request once and fails closed if the limiter is unavailable", async () => {
    let calls = 0;
    const access = buildAccess(parseTeams(JSON.stringify(teams)), async () => {
      if (++calls > 1) throw new Error("Redis offline");
      return { count: 1, retryAfter: 60 };
    });
    const req = { headers: { authorization: "Bearer " + key } } as Request;
    const route = { kind: "scrape" };
    for (let i = 0; i < 2; i++)
      expect(await access.auth.authenticate(req, route)).toMatchObject({
        ok: true,
        caller: { teamId },
      });
    expect(calls).toBe(1);
    expect(
      await access.auth.authenticate({ ...req } as Request, route),
    ).toMatchObject({ ok: false, refusal: { status: 503 } });
    expect(await access.limits.teamConcurrency(teamId)).toBe(5);
    expect(await access.limits.teamConcurrency("unknown")).toBe(1);
  });
});
