import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  describeIf,
  TEST_API_URL,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
  HAS_AI,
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
const get = (path: string, token = owner) =>
  api.get("/v2" + path).set("Authorization", token);
const remove = (path: string) =>
  api.delete("/v2" + path).set("Authorization", owner);

const task = {
  prompt: "Collect page text",
  urls: [TEST_SUITE_WEBSITE],
  mode: "collect",
};
async function awaitResult(path: string) {
  for (let n = 0; n < 100; n++) {
    const { body } = await get(path).expect(200);
    if (body.status !== "processing") return body;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error("Timed out waiting for collection");
}
describeIf(keyed)("Background research", () => {
  it(
    "isolates results, traces and snapshots",
    async () => {
      await post("/agent", { ...task, urls: [] }).expect(400);
      await post("/agent", { ...task, urls: ["file:///no"] }).expect(400);
      const {
        body: { id },
      } = await post("/agent", task).expect(200);
      const path = "/agent/" + id;
      await get(path, other).expect(404);
      const r = await awaitResult(path);
      expect(r.status).toBe("completed");
      expect(r.data.pages[0].markdown).toContain("Smartcrawl");
      expect(r.creditsUsed).toBe(1);
      expect((await get("/agent")).body.agents).toContainEqual(
        expect.objectContaining({ id }),
      );
      const { events } = (await get(path + "/trace").expect(200)).body;
      expect(events.map((e: { type: string }) => e.type)).toEqual([
        "run.started",
        "artifact.updated",
        "run.finished",
      ]);
      const snapshot = path + "/snapshots/" + events[1].artifact.snapshotId;
      await get(snapshot, other).expect(404);
      expect(
        JSON.parse((await get(snapshot).expect(200)).body.snapshot),
      ).toEqual(r.data);
      await get(path + "/snapshots/" + randomUUID()).expect(404);
    },
    scrapeTimeout,
  );
  it("rejects unsafe output keys and more than five URLs before inference", async () => {
    await post("/agent", {
      prompt: "test",
      schema: {
        type: "object",
        properties: { constructor: { type: "string" } },
      },
    }).expect(400);
    await post("/agent", {
      ...task,
      urls: Array(6).fill(TEST_SUITE_WEBSITE),
    }).expect(400);
  });
  it(
    "cancels a running collection and preserves terminal state",
    async () => {
      const {
        body: { id },
      } = await post("/agent", {
        ...task,
        urls: Array.from(
          { length: 5 },
          () => TEST_SUITE_WEBSITE + "/?n=" + randomUUID(),
        ),
      }).expect(200);
      const path = "/agent/" + id;
      await remove(path).expect(200);
      expect((await get(path)).body.code).toBe("CANCELLED");
      await remove(path).expect(409);
    },
    scrapeTimeout,
  );
});
describeIf(keyed && !HAS_AI && !process.env.OPENAI_BASE_URL)(
  "Optional provider",
  () => {
    it("requires explicit collect mode without AI", async () => {
      expect(
        (await post("/agent", { prompt: "Summarize" }).expect(503)).body.code,
      ).toBe("LLM_NOT_CONFIGURED");
    });
  },
);
describeIf(keyed && HAS_AI)("Configured agent", () => {
  it(
    "conforms to a small output schema",
    async () => {
      const {
        body: { id },
      } = await post("/agent", {
        ...task,
        mode: "extract",
        prompt: "Return the name of the project",
        schema: {
          type: "object",
          properties: { name: { type: "string" } },
          required: ["name"],
        },
      }).expect(200);
      const r = await awaitResult("/agent/" + id);
      expect(r.data.name).toMatch(/smartcrawl/i);
      const {
        body: { events },
      } = await get("/agent/" + id + "/trace").expect(200);
      expect(
        events.some((e: { type: string }) => e.type === "progress.reported"),
      ).toBe(true);
    },
    scrapeTimeout,
  );

  it(
    "returns a response from the configured model",
    async () => {
      const {
        body: { id },
      } = await post("/agent", {
        ...task,
        mode: "chat",
        prompt: "What is the name of the project?",
      }).expect(200);
      expect((await awaitResult("/agent/" + id)).data.answer).toMatch(
        /smartcrawl/i,
      );
    },
    scrapeTimeout,
  );
});
