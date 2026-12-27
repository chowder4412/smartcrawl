import { randomUUID } from "node:crypto";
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
const owner = "Bearer " + process.env.TEST_API_KEY;
const other = "Bearer " + process.env.TEST_OTHER_KEY;
const post = (path: string, body: object) =>
  api
    .post("/v2" + path)
    .set("Authorization", owner)
    .send(body);

describeIf(keyed)("Local support", () => {
  it("provides parameter guidance and rejects empty questions", async () => {
    await post("/support/ask", { question: " " }).expect(400);
    const result = await post("/support/ask", {
      question: "Why am I getting stale cache results?",
    }).expect(200);
    expect(result.body.fixParameters).toMatchObject({ maxAge: 0 });
    expect(result.body.durationMs).toBeGreaterThanOrEqual(0);
  });
  it(
    "checks job IDs against the caller's activity before diagnosis",
    async () => {
      const { body } = await post("/scrape", {
        url: TEST_SUITE_WEBSITE + "/?help=" + randomUUID(),
      }).expect(200);
      const input = {
        question: "Why did this run fail?",
        jobId: body.data.metadata.scrapeId,
      };
      const response = await post("/support/ask", input).expect(200);
      expect(response.body.validation.endpoint).toBe("scrape");
      await api
        .post("/v2/support/ask")
        .set("Authorization", other)
        .send(input)
        .expect(404);
      await post("/support/ask", { ...input, jobId: randomUUID() }).expect(404);
    },
    scrapeTimeout,
  );
});
