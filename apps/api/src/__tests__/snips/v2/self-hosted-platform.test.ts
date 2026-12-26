import { randomUUID } from "node:crypto";
import {
  describeIf,
  itIf,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
  ALLOW_TEST_SUITE_WEBSITE,
  HAS_PLAYWRIGHT,
} from "../lib";
import request, {
  idmux,
  type Identity,
  scrapeRaw,
  scrapeTimeout,
  TEST_API_URL,
} from "./lib";

describeIf(TEST_SELF_HOST)("Self-hosted platform", () => {
  let identity: Identity;
  const source = () => TEST_SUITE_WEBSITE + "/?testId=" + randomUUID();

  beforeAll(async () => {
    identity = await idmux({
      name: "platform",
      concurrency: 10,
      credits: 1000,
    });
  }, scrapeTimeout);

  it(
    "returns current team usage and an explicit unlimited balance",
    async () => {
      for (const unit of ["credit", "token"]) {
        const result = await request(TEST_API_URL)
          .get("/v2/team/" + unit + "-usage")
          .set("Authorization", "Bearer " + identity.apiKey);
        expect(result.statusCode).toBe(200);
        expect(
          result.body.data[
            unit === "credit" ? "remainingCredits" : "remainingTokens"
          ],
        ).toBe(-1);
        expect(result.body.data.used).toBeGreaterThanOrEqual(0);
      }
    },
    scrapeTimeout,
  );

  it(
    "points legacy extraction callers to the supported JSON format",
    async () => {
      const res = await request(TEST_API_URL)
        .post("/v2/extract")
        .set("Authorization", "Bearer " + identity.apiKey)
        .send({ urls: [source()] });
      expect(res.statusCode).toBe(410);
      expect(res.body.code).toBe("ENDPOINT_REMOVED");
    },
    scrapeTimeout,
  );

  it(
    "rejects negative cache ages and unsafe tracking inputs",
    async () => {
      for (const options of [
        { maxAge: -1 },
        {
          formats: ["markdown", "changeTracking"],
          headers: { Authorization: "private" },
        },
        { formats: ["markdown", "changeTracking"], zeroDataRetention: true },
      ]) {
        const res = await scrapeRaw({ url: source(), ...options }, identity);
        expect(res.statusCode).toBe(400);
      }
    },
    scrapeTimeout,
  );

  itIf(ALLOW_TEST_SUITE_WEBSITE)(
    "reuses opted-in responses and respects no-store and refresh",
    async () => {
      const url = source();
      const read = async (maxAge: number, storeInCache = true) => {
        const res = await scrapeRaw({ url, maxAge, storeInCache }, identity);
        expect(res.statusCode).toBe(200);
        return res.body.data.metadata.cacheState;
      };
      expect(await read(60000, false)).toBe("miss");
      expect(await read(60000)).toBe("miss");
      expect(await read(60000)).toBe("hit");
      expect(await read(0)).toBe("miss");
    },
    scrapeTimeout,
  );

  itIf(ALLOW_TEST_SUITE_WEBSITE)(
    "compares fresh snapshots and isolates tracking tags",
    async () => {
      const url = source();
      const track = async (tag: string) => {
        const res = await scrapeRaw(
          {
            url,
            formats: [
              "markdown",
              { type: "changeTracking", modes: ["git-diff", "json"], tag },
            ],
          },
          identity,
        );
        expect(res.statusCode).toBe(200);
        return res.body.data.changeTracking.changeStatus;
      };
      expect(await track("alpha")).toBe("new");
      expect(await track("alpha")).toBe("same");
      expect(await track("beta")).toBe("new");
    },
    scrapeTimeout,
  );

  itIf(HAS_PLAYWRIGHT && ALLOW_TEST_SUITE_WEBSITE)(
    "takes a real viewport screenshot and captures actions",
    async () => {
      const res = await scrapeRaw(
        {
          url: source(),
          formats: ["screenshot"],
          actions: [
            { type: "wait", selector: "body" },
            { type: "scrape" },
            { type: "screenshot", viewport: { width: 480, height: 320 } },
          ],
        },
        identity,
      );
      expect(res.statusCode).toBe(200);
      expect(res.body.data.screenshot).toMatch(/^data:image\/png;base64,iVBOR/);
      expect(res.body.data.actions.scrapes[0].html).toContain("Smartcrawl");
      const image = Buffer.from(
        res.body.data.actions.screenshots[0].split(",")[1],
        "base64",
      );
      expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([
        480, 320,
      ]);
    },
    scrapeTimeout,
  );
});
