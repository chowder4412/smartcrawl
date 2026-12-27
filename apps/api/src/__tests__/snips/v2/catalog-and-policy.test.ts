import request from "supertest";
import {
  describeIf,
  TEST_SELF_HOST,
  TEST_API_URL,
  TEST_SUITE_WEBSITE,
} from "../lib";
import { scrapeTimeout } from "./lib";
const api = request(TEST_API_URL);
const keyed = TEST_SELF_HOST && process.env.TEST_KEYED_SERVER === "true";
const catalog = "/v2/search/developer/documents/";
const token = "Bearer " + process.env.TEST_SETTINGS_KEY;
const post = (path: string, body: object) =>
  api
    .post("/v2/" + path)
    .set("Authorization", token)
    .send(body);

describeIf(keyed && !!process.env.SMARTCRAWL_INDEX_FILE)(
  "Local developer citations",
  () => {
    it("resolves an indexed document as authenticated JSON only", async () => {
      const { body } = await post("search/developer", {
        query: "workers",
        sources: ["smartcrawl-docs"],
      }).expect(200);
      const id = body.results[0].id;
      expect(new URL(body.results[0].passages[0].citation_url).pathname).toBe(
        catalog + id,
      );
      await api.get(catalog + id).expect(401);
      const doc = await api
        .get(catalog + id)
        .set("Authorization", token)
        .expect(200);
      expect(doc.type).toBe("application/json");
      expect(doc.body.data.text).toContain("workers");
      expect(doc.headers["cache-control"]).toContain("no-store");
      await api
        .get(catalog + "unlisted")
        .set("Authorization", token)
        .expect(404);
      await api
        .get(catalog + "..%2F..%2Fsecrets")
        .set("Authorization", token)
        .expect(400);
    });
  },
);
describeIf(keyed && process.env.TEST_POLICY_KEY !== undefined)(
  "Discovered links",
  () => {
    it(
      "keeps allowed pages and drops blocked hosts from a live crawl",
      async () => {
        const auth = "Bearer " + process.env.TEST_POLICY_KEY;
        const set = (body: object) =>
          api
            .put("/v2/team/threat-protection")
            .set("Authorization", auth)
            .send(body)
            .expect(200);
        const run = async () => {
          const { body } = await api
            .post("/v2/crawl")
            .set("Authorization", auth)
            .send({
              url: TEST_SUITE_WEBSITE + "/policy-links.html",
              allowExternalLinks: true,
              crawlEntireDomain: true,
              limit: 3,
              maxDiscoveryDepth: 1,
              sitemap: "skip",
              scrapeOptions: { maxAge: 0 },
            })
            .expect(200);
          const status = () =>
            api
              .get("/v2/crawl/" + body.id)
              .set("Authorization", auth)
              .expect(200);
          await expect
            .poll(async () => (await status()).body.status, {
              timeout: scrapeTimeout / 2,
              interval: 1000,
            })
            .toBe("completed");
          return (await status()).body.data.map(
            (r: { metadata: { sourceURL: string } }) =>
              new URL(r.metadata.sourceURL).pathname,
          );
        };
        try {
          const control = await run();
          expect(control).toContain("/policy-blocked.html");
          await set({
            mode: "normal",
            blacklist: ["localhost"],
            failurePolicy: "open",
          });
          const links = await run();
          expect(links).toContain("/policy-child.html");
          expect(links).not.toContain("/policy-blocked.html");
        } finally {
          await set({ mode: "off" });
        }
      },
      2 * scrapeTimeout,
    );
  },
);
