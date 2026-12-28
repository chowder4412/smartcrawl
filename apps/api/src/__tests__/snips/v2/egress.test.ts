import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import request from "supertest";
import {
  describeIf,
  TEST_SELF_HOST,
  TEST_API_URL,
  HAS_PLAYWRIGHT,
} from "../lib";
import { scrapeTimeout } from "./lib";

const api = request(TEST_API_URL);
const auth = "Bearer " + process.env.TEST_EGRESS_KEY;
const post = (path: string, body: object) =>
  api
    .post("/v2/" + path)
    .set("Authorization", auth)
    .send(body);
const rules = (body: object) =>
  api
    .put("/v2/team/threat-protection")
    .set("Authorization", auth)
    .send(body)
    .expect(200);
describeIf(
  TEST_SELF_HOST &&
    process.env.TEST_KEYED_SERVER === "true" &&
    !!process.env.TEST_EGRESS_KEY,
)("Outbound destinations", () => {
  it(
    "refuses insecure, incompatible and unconfigured signed requests before scraping",
    async () => {
      const req = { url: "https://example.org/", webBotAuth: true };
      await post("scrape", { ...req, url: "http://example.org/" }).expect(422);
      await post("scrape", { ...req, formats: ["screenshot"] }).expect(422);
      await post("scrape", req).expect(403);
    },
    scrapeTimeout,
  );
  let open = "",
    blocked = "",
    hits = 0,
    leaked = false;
  const site = createServer((req, res) => {
    if (req.headers.host?.startsWith("localhost:")) {
      hits++;
      if (
        req.headers["x-private-fixture"] ||
        req.headers.authorization ||
        req.headers.cookie
      )
        leaked = true;
    }
    const path = req.url;
    if (path === "/ok" || path === "/redirect") {
      res.writeHead(302, {
        location: (path === "/ok" ? open : blocked) + "/target",
      });
      return res.end();
    }
    if (path === "/sitemap.xml") {
      res.setHeader("Content-Type", "application/xml");
      return res.end(
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>' +
          blocked +
          "/nested.xml</loc></sitemap></sitemapindex>",
      );
    }
    if (path === "/robots.txt") return res.end("User-agent: *\nAllow: /");
    res.setHeader("Content-Type", "text/html");
    res.end(
      "<html><body><main><h1>Local destination</h1>" +
        (path === "/page"
          ? '<img src="' +
            blocked +
            '/image"><a id="next" href="' +
            blocked +
            '/click">Open next</a><input id="field" value="initial">'
          : "") +
        "</main></body></html>",
    );
  });
  beforeAll(async () => {
    site.listen(0, "127.0.0.1");
    await once(site, "listening");
    const port = (site.address() as AddressInfo).port;
    open = "http://127.0.0.1:" + port;
    blocked = "http://localhost:" + port;
    await rules({
      mode: "normal",
      failurePolicy: "open",
      blacklist: ["localhost"],
    });
  });
  afterAll(async () => {
    site.closeAllConnections();
    site.close();
    await rules({ mode: "off" });
  });
  it(
    "allows same-host redirects and blocks redirect and sitemap targets before any request",
    async () => {
      const ok = await post("scrape", { url: open + "/ok", maxAge: 0 }).expect(
        200,
      );
      expect(ok.body.data.markdown).toContain("Local destination");
      const r = await post("scrape", {
        url: open + "/redirect",
        maxAge: 0,
        timeout: 12000,
      });
      expect(r.body.data?.markdown ?? "").not.toContain("Local destination");
      await post("map", {
        url: open + "/sitemap.xml",
        sitemap: "only",
        timeout: 10000,
      });
      expect(hits).toBe(0);
    },
    scrapeTimeout,
  );
  it.runIf(HAS_PLAYWRIGHT)(
    "blocks browser subresources, redirects and click navigations",
    async () => {
      const {
        body: { id },
      } = await post("browser", {}).expect(200);
      const run = (actions: object[]) =>
        post("browser/" + id + "/execute", { actions, timeout: 5 });
      try {
        await run([
          { type: "goto", url: open + "/page" },
          { type: "wait", milliseconds: 250 },
        ]).expect(200);
        await run([{ type: "click", selector: "#next" }]);
        await run([{ type: "goto", url: open + "/redirect" }]);
        expect(hits).toBe(0);
      } finally {
        await api.delete("/v2/browser/" + id).set("Authorization", auth);
      }
    },
    scrapeTimeout,
  );
  it(
    "allows a control request to the second host without replaying origin credentials",
    async () => {
      await rules({ mode: "off" });
      const r = await post("scrape", {
        url: open + "/redirect",
        maxAge: 0,
        headers: {
          "X-Private-Fixture": "fixture",
          Authorization: "Bearer test",
          Cookie: "foo=example",
        },
      }).expect(200);
      expect(r.body.data.markdown).toContain("Local destination");
      expect(hits).toBeGreaterThan(0);
      expect(leaked).toBe(false);
    },
    scrapeTimeout,
  );
});
