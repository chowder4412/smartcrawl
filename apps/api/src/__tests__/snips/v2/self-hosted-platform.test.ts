import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  describeIf,
  itIf,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
  ALLOW_TEST_SUITE_WEBSITE,
  HAS_PLAYWRIGHT,
  HAS_FIRE_ENGINE,
} from "../lib";
import request, {
  idmux,
  type Identity,
  scrapeRaw,
  endpointFeedbackRaw,
  searchFeedbackRaw,
  scrapeTimeout,
  TEST_API_URL,
} from "./lib";

describeIf(TEST_SELF_HOST)("Self-hosted platform", () => {
  let identity: Identity;
  let revision = 1;
  let pageUrl: string;
  let requests = 0;
  const fixture = createServer((req, res) => {
    if (req.url?.startsWith("/page")) requests++;
    res.setHeader(
      "Cache-Control",
      req.url?.includes("private") ? "no-store" : "public, max-age=60",
    );
    res.setHeader("Content-Type", "text/html");
    res.end(
      "<html><body><main><h1>Smartcrawl</h1><p>Fixture revision " +
        revision +
        "</p></main></body></html>",
    );
  });
  beforeAll(async () => {
    if (!ALLOW_TEST_SUITE_WEBSITE) return;
    fixture.listen(0, "127.0.0.1");
    await once(fixture, "listening");
    const address = fixture.address();
    if (!address || typeof address === "string")
      throw new Error("Fixture unavailable");
    pageUrl =
      "http://127.0.0.1:" + address.port + "/page?testId=" + randomUUID();
  }, scrapeTimeout);
  afterAll(() => {
    fixture.close();
  });
  const source = () => TEST_SUITE_WEBSITE + "/?testId=" + randomUUID();

  beforeAll(async () => {
    identity = await idmux({
      name: "platform",
      concurrency: 10,
      credits: 1000,
    });
  }, scrapeTimeout);

  itIf(ALLOW_TEST_SUITE_WEBSITE)(
    "lists local jobs and stores feedback once per job",
    async () => {
      const page = await scrapeRaw({ url: source() }, identity);
      expect(page.statusCode).toBe(200);
      const id = page.body.data.metadata.scrapeId;
      expect(id).toBeTruthy();
      const activity = await request(TEST_API_URL)
        .get("/v2/team/activity?endpoint=scrape&limit=100")
        .set("Authorization", "Bearer " + identity.apiKey);
      expect(activity.statusCode).toBe(200);
      expect(activity.body.data).toContainEqual(
        expect.objectContaining({ id, endpoint: "scrape", target: null }),
      );
      const body = {
        endpoint: "scrape",
        jobId: id,
        rating: "good",
        note: "Readable output",
      };
      const first = await endpointFeedbackRaw(body, identity);
      expect(first.statusCode).toBe(200);
      expect(first.body.alreadySubmitted).toBe(false);
      const second = await endpointFeedbackRaw(
        { ...body, note: "Updated assessment" },
        identity,
      );
      expect(second.body.feedbackId).toBe(first.body.feedbackId);
      expect(second.body.alreadySubmitted).toBe(true);
      expect(second.body.creditsRefunded).toBe(0);
      expect(
        (
          await searchFeedbackRaw(
            id,
            { rating: "bad", missingContent: [{ topic: "Missing results" }] },
            identity,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (await endpointFeedbackRaw({ ...body, rating: "invalid" }, identity))
          .statusCode,
      ).toBe(400);
    },
    scrapeTimeout,
  );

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
      const read = async (
        maxAge: number,
        storeInCache = true,
        url = pageUrl,
      ) => {
        const res = await scrapeRaw({ url, maxAge, storeInCache }, identity);
        expect(res.statusCode).toBe(200);
        return res.body.data.metadata.cacheState;
      };
      expect(await read(60000, false)).toBe("miss");
      expect(await read(60000)).toBe("miss");
      const fetched = requests;
      expect(await read(60000)).toBe("hit");
      expect(requests).toBe(fetched);
      expect(await read(0)).toBe("miss");
      expect(requests).toBeGreaterThan(fetched);
      expect(await read(60000, true, pageUrl + "&private")).toBe("miss");
      expect(await read(60000, true, pageUrl + "&private")).toBe("miss");
    },
    scrapeTimeout,
  );

  itIf(ALLOW_TEST_SUITE_WEBSITE)(
    "compares fresh snapshots and isolates tracking tags",
    async () => {
      const url = pageUrl + "&track";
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
        return res.body.data.changeTracking;
      };
      expect((await track("alpha")).changeStatus).toBe("new");
      expect((await track("alpha")).changeStatus).toBe("same");
      revision++;
      const changed = await track("alpha");
      expect(changed.changeStatus).toBe("changed");
      expect(changed.diff).toContain("+Fixture revision 2");
      expect(changed.json.markdown.previous).toContain("revision 1");
      expect((await track("beta")).changeStatus).toBe("new");
    },
    scrapeTimeout,
  );

  itIf(HAS_PLAYWRIGHT && !HAS_FIRE_ENGINE && ALLOW_TEST_SUITE_WEBSITE)(
    "rejects actions unavailable to the local browser",
    async () => {
      const res = await scrapeRaw(
        {
          url: source(),
          actions: [{ type: "executeJavascript", script: "1" }],
        },
        identity,
      );
      expect(res.statusCode).toBe(400);
      expect(res.body.code).toBe("SCRAPE_ACTIONS_NOT_SUPPORTED");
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
