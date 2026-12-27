import { randomUUID } from "node:crypto";
import request from "supertest";
import { z } from "zod";
import {
  describeIf,
  TEST_API_URL,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
} from "../lib";
import { scrapeTimeout } from "./lib";

const api = request(TEST_API_URL);
const site = () => TEST_SUITE_WEBSITE + "/?testId=" + randomUUID();

const get = (key: string) =>
  api.get("/v2/concurrency-check").set("Authorization", "Bearer " + key);

// Run by the isolated keyed harness. These are disposable per-run identities.
describeIf(TEST_SELF_HOST && process.env.TEST_KEYED_SERVER === "true")(
  "Keyed self-hosted server",
  () => {
    const owner = "Bearer " + process.env.TEST_API_KEY;
    const other = "Bearer " + process.env.TEST_OTHER_KEY;
    it("exposes liveness and dependency readiness without credentials", async () => {
      for (const check of ["liveness", "readiness"]) {
        const res = await api.get("/health/" + check);
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({ status: "ok" });
      }
    });

    it(
      "denies missing, unknown and malformed credentials before parsing",
      async () => {
        for (const key of [
          "",
          "Token bogus",
          "Bearer unknown",
          "Bearer sc-" + randomUUID(),
        ]) {
          const res = await api
            .post("/v2/scrape")
            .set("Authorization", key)
            .set("Content-Type", "application/json")
            .send("{");
          expect(res.statusCode).toBe(401);
          expect(res.headers["www-authenticate"]).toContain("Bearer");
          expect(res.text).not.toContain("bogus");
        }
        expect(
          (await api.get("/v2/team/activity").set("X-Team-Id", randomUUID()))
            .statusCode,
        ).toBe(401);
        expect((await api.post("/v2/parse/upload-url")).statusCode).toBe(401);
        expect((await api.get("/v2/parse/formats")).statusCode).toBe(401);
      },
      scrapeTimeout,
    );

    it(
      "shares the team window across rotated keys and denies only the exhausted team",
      async () => {
        const responses = await Promise.all(
          Array.from({ length: 8 }, (_, i) =>
            get(
              i % 2
                ? process.env.TEST_RATE_KEY!
                : process.env.TEST_ROTATION_KEY!,
            ),
          ),
        );
        expect(responses.filter(r => r.statusCode === 200)).toHaveLength(3);
        const blocked = responses.filter(r => r.statusCode === 429);
        expect(blocked).toHaveLength(5);
        for (const r of blocked) {
          expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
        }
        const res = await get(process.env.TEST_API_KEY!);
        expect(res.statusCode).toBe(200);
        expect(res.body.maxConcurrency).toBe(2);
        expect(res.headers["cache-control"]).toContain("no-store");
        expect(res.headers["x-content-type-options"]).toBe("nosniff");
      },
      scrapeTimeout,
    );

    it(
      "keeps activity, results, feedback and cached documents with their team",
      async () => {
        const url = site();
        const scrape = (key: string) =>
          api
            .post("/v2/scrape")
            .set("Authorization", key)
            .send({ url, maxAge: 60_000, storeInCache: true });
        const page = await scrape(owner);
        expect(page.statusCode).toBe(200);
        expect(page.body.data.markdown).toContain("Smartcrawl");
        const id = page.body.data.metadata.scrapeId;
        expect(id).toBeTruthy();
        const activity = async (key: string) =>
          z
            .array(z.object({ id: z.string() }))
            .parse(
              (
                await api
                  .get("/v2/team/activity")
                  .set("Authorization", key)
                  .set("X-Team-Id", process.env.TEST_TEAM_ID!)
                  .expect(200)
              ).body.data,
            );
        expect(await activity(owner)).toContainEqual(
          expect.objectContaining({ id }),
        );
        expect(await activity(other)).not.toContainEqual(
          expect.objectContaining({ id }),
        );
        const foreign = await api
          .get("/v2/scrape/" + id)
          .set("Authorization", other);
        expect([403, 404]).toContain(foreign.statusCode);
        expect(foreign.body.data).toBeUndefined();
        await api
          .post("/v2/feedback")
          .set("Authorization", other)
          .send({
            endpoint: "scrape",
            jobId: id,
            rating: "good",
            note: "Other team",
          })
          .expect(404);
        const second = await scrape(other);
        expect(second.statusCode).toBe(200);
        expect(second.body.data.metadata.cacheState).toBe("miss");
      },
      scrapeTimeout,
    );

    it(
      "rejects excessive fan-out before queueing work",
      async () => {
        for (const [endpoint, body] of [
          ["crawl", { url: site(), limit: 11 }],
          ["batch/scrape", { urls: Array.from({ length: 11 }, site) }],
          ["search", { query: "Smartcrawl", limit: 11 }],
          ["map", { url: site(), limit: 11 }],
        ] as const) {
          const res = await api
            .post("/v2/" + endpoint)
            .set("Authorization", owner)
            .send(body);
          expect(res.statusCode).toBe(400);
          expect(res.body.code).toBe("REQUEST_LIMIT_EXCEEDED");
        }
      },
      scrapeTimeout,
    );

    it(
      "bounds multipart metadata and rejects unsupported encodings",
      async () => {
        const upload = api.post("/v2/parse").set("Authorization", owner);
        for (let i = 0; i < 70; i++) {
          upload.field("key" + i, "value");
        }
        const result = await upload.attach(
          "file",
          Buffer.from("<h1>Test</h1>"),
          "file.html",
        );
        expect(result.statusCode).toBe(400);
        expect(result.body.error).toContain("Too many fields");
        await api
          .post("/v2/scrape")
          .set("Authorization", owner)
          .set("Content-Type", "application/json")
          .set("Content-Encoding", "unknown")
          .send("{}")
          .expect(415);
      },
      scrapeTimeout,
    );

    it(
      "accepts a signed upload but refuses a different team's parse",
      async () => {
        const issued = await api
          .post("/v2/parse/upload-url")
          .set("Authorization", owner)
          .send({ filename: "page.html", contentType: "text/html" })
          .expect(200);
        const { uploadRef, uploadUrl } = issued.body.data;
        const target = new URL(uploadUrl);
        await api
          .put(target.pathname + "?uploadRef=bad")
          .set("Content-Type", "application/octet-stream")
          .send("bad")
          .expect(400);
        await api
          .put(target.pathname + target.search)
          .set("Content-Type", "application/octet-stream")
          .send("<main>Smartcrawl tenant document</main>")
          .expect(200);
        await api
          .put(target.pathname + target.search)
          .set("Content-Type", "application/octet-stream")
          .send("replacement")
          .expect(409);
        await api
          .post("/v2/parse")
          .set("Authorization", other)
          .send({ uploadRef })
          .expect(403);
        const result = await api
          .post("/v2/parse")
          .set("Authorization", owner)
          .send({ uploadRef })
          .expect(200);
        expect(result.body.data.markdown).toContain(
          "Smartcrawl tenant document",
        );
      },
      scrapeTimeout,
    );
  },
);
