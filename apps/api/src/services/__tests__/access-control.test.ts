import { describe, expect, it } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { buildAccess, parseTeams, validateDeployment } from "../access-control";
import { memoryUploads } from "../../service/defaults";
import express from "express";
import request from "supertest";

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
      if (++calls > 1) {
        throw new Error("Redis offline");
      }
      return { count: 1, retryAfter: 60 };
    });
    const app = express();
    app.get("/", async (req, res) => {
      const route = { kind: "scrape" };
      const first = await access.auth.authenticate(req, route);
      if (!first.ok) {
        res.sendStatus(first.refusal.status);
        return;
      }
      const second = await access.auth.authenticate(req, route);
      res.json(second);
    });
    const get = () =>
      request(app)
        .get("/")
        .set("Authorization", "Bearer " + key);
    expect((await get().expect(200)).body).toMatchObject({
      ok: true,
      caller: { teamId },
    });
    expect(calls).toBe(1);
    await get().expect(503);
    expect(await access.limits.teamConcurrency(teamId)).toBe(5);
    expect(await access.limits.teamConcurrency("unknown")).toBe(1);
  });
});

describe("local upload limits", () => {
  it("limits retained bytes, prevents replacement and frees only the owner's upload", async () => {
    const driver = memoryUploads({ maxBytes: 8, maxTeamBytes: 5 }).driver();
    const prepare = async (teamId: string) => {
      const ref = {
        teamId,
        uploadId: randomUUID(),
        objectPath: "file",
        maxBytes: 10,
      };
      const prepared = await driver.prepareUpload({
        ...ref,
        filename: "file.html",
        uploadRef: "test",
        publicBaseUrl: "http://localhost",
        expiresAt: Date.now() + 5000,
      });
      if (!prepared.ok) {
        throw new Error("Fixture setup failed");
      }
      await prepared.commit?.();
      return ref;
    };
    const a = await prepare(teamId);
    const b = await prepare(teamId);
    const c = await prepare(randomUUID());
    const receive = (ref: typeof a, size: number) =>
      driver.receiveUpload!({ ...ref, body: Buffer.alloc(size) });
    expect(await receive(a, 5)).toEqual({ ok: true });
    expect(await receive(a, 1)).toMatchObject({ status: 409 });
    expect(await receive(b, 1)).toMatchObject({ status: 429 });
    expect(await receive(c, 4)).toMatchObject({ status: 503 });
    await driver.delete({ ...a, teamId: c.teamId });
    expect(await driver.read(a)).toHaveLength(5);
    await driver.delete(a);
    expect(await receive(b, 5)).toEqual({ ok: true });
    expect(await receive(c, 3)).toEqual({ ok: true });
  });
});
