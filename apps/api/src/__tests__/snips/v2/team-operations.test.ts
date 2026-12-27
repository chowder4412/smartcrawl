import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import {
  describeIf,
  TEST_API_URL,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
} from "../lib";
import { scrapeTimeout } from "./lib";
const keyed = TEST_SELF_HOST && process.env.TEST_KEYED_SERVER === "true";
const api = request(TEST_API_URL);
const owner = "Bearer " + process.env.TEST_SETTINGS_KEY;
const other = "Bearer " + process.env.TEST_OTHER_KEY;
const post = (path: string, body: object) =>
  api
    .post("/v2" + path)
    .set("Authorization", owner)
    .send(body);
const get = (path: string, token = owner) =>
  api.get("/v2" + path).set("Authorization", token);
const remove = (path: string) =>
  api.delete("/v2" + path).set("Authorization", owner);
const put = (path: string, body: object) =>
  api
    .put("/v2" + path)
    .set("Authorization", owner)
    .send(body);

describeIf(keyed)("Team policy", () => {
  it(
    "applies host rules to entry URLs without changing another team's policy",
    async () => {
      const path = "/team/threat-protection";
      await put(path, { mode: "normal", riskScoreThreshold: 101 }).expect(400);
      const before = (await get(path, other)).body.data;
      try {
        const policy = {
          mode: "normal",
          blacklist: ["*.example.invalid"],
          whitelist: ["allowed.example.invalid"],
          blockedTlds: ["zip"],
          failurePolicy: "open",
          allowRequestOverrides: false,
        };
        await put(path, policy).expect(200);
        expect((await get(path).expect(200)).body.data).toMatchObject(policy);
        expect((await get(path, other)).body.data).toEqual(before);
        for (const route of ["/scrape", "/map", "/crawl"]) {
          const r = await post(route, {
            url: "https://blocked.example.invalid",
          }).expect(403);
          expect(r.body.code).toBe("THREAT_BLOCKED");
        }
        await post("/batch/scrape", { urls: ["https://example.zip"] }).expect(
          403,
        );
        await post("/scrape", {
          url: TEST_SUITE_WEBSITE,
          threatProtection: { mode: "off" },
        }).expect(403);
        await post("/scrape", { url: TEST_SUITE_WEBSITE }).expect(200);
      } finally {
        await put(path, { mode: "off" }).expect(200);
      }
    },
    scrapeTimeout,
  );
  it(
    "stores a private key without exposing it and reports unavailable directories",
    async () => {
      const path = "/team/web-bot-auth";
      const options = {
        enabled: true,
        signatureAgent: "https://bot.example.invalid",
        userAgent: "SmartcrawlTest/1",
        robotsUserAgent: "SmartcrawlTest",
      };
      const privateKey = generateKeyPairSync("ed25519")
        .privateKey.export({ format: "pem", type: "pkcs8" })
        .toString();
      await put(path, { ...options, privateKey: "invalid" }).expect(400);
      await put(path, {
        ...options,
        privateKey,
        signatureAgent: "https://127.0.0.1",
      }).expect(400);
      try {
        const saved = await put(path, { ...options, privateKey }).expect(200);
        expect(saved.text).not.toContain("PRIVATE KEY");
        expect(saved.body.data.publicJwk.crv).toBe("Ed25519");
        expect((await get(path, other)).body.data.configured).toBe(false);
        const reread = (await get(path).expect(200)).body.data;
        expect(reread).not.toHaveProperty("privateKey");
        expect(reread.keyId).toBe(saved.body.data.publicJwk.kid);
        expect(
          (await put(path, { ...options, enabled: false })).body.data.keyId,
        ).toBe(reread.keyId);
        expect(
          (await post(path + "/verify", {}).expect(200)).body.data.ok,
        ).toBe(false);
      } finally {
        await remove(path).expect(200);
      }
      await post(path + "/verify", {}).expect(404);
    },
    scrapeTimeout,
  );
});
