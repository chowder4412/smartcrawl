import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  describeIf,
  TEST_API_URL,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
  HAS_PLAYWRIGHT,
} from "../lib";
import { scrapeTimeout } from "./lib";

const api = request(TEST_API_URL);
const owner = "Bearer " + process.env.TEST_API_KEY;
const other = "Bearer " + process.env.TEST_OTHER_KEY;
const post = (path: string, body: object) =>
  api
    .post("/v2/" + path)
    .set("Authorization", owner)
    .send(body);
const remove = (path: string) =>
  api.delete("/v2/" + path).set("Authorization", owner);
const get = (path: string) =>
  api.get("/v2/" + path).set("Authorization", owner);
describeIf(
  TEST_SELF_HOST && HAS_PLAYWRIGHT && process.env.TEST_KEYED_SERVER === "true",
)("Isolated browser sessions", () => {
  it(
    "retains a form only for the owner until explicit teardown",
    async () => {
      const url = TEST_SUITE_WEBSITE + "/retention.html";
      await post("scrape", {
        url,
        retainBrowserSession: true,
        zeroDataRetention: true,
      }).expect(422);
      const { body } = await post("scrape", {
        url,
        retainBrowserSession: true,
        actions: [
          { type: "click", selector: "#state" },
          { type: "write", text: "held-value" },
        ],
      }).expect(200);
      const path = "scrape/" + body.data.metadata.scrapeId + "/interact";
      const command = { actions: [{ type: "value", selector: "#state" }] };
      try {
        await api
          .post("/v2/" + path)
          .set("Authorization", other)
          .send(command)
          .expect(404);
        const result = await post(path, command).expect(200);
        expect(result.body).toMatchObject({
          handoff: "retained",
          stdout: "held-value",
        });
        const fresh = await post("browser", {}).expect(200);
        const route = "browser/" + fresh.body.id;
        try {
          const blank = await post(route + "/execute", {
            actions: [{ type: "goto", url }, ...command.actions],
          }).expect(200);
          expect(blank.body.stdout).not.toContain("held-value");
          await api
            .get("/v2/" + route + "/view")
            .set("Authorization", other)
            .expect(404);
          await get(route + "/view")
            .expect("Content-Type", /image\/jpeg/)
            .expect("Cache-Control", /no-store/)
            .expect(200);
        } finally {
          await remove(route).expect(200);
        }
      } finally {
        await remove(path).expect(200);
      }
      await post(path, command).expect(404);
    },
    scrapeTimeout,
  );
  it(
    "runs bounded navigation, preserves a page and enforces team boundaries",
    async () => {
      const name = randomUUID();
      await post("interact", { ttl: 1 }).expect(400);
      const {
        body: { id },
      } = await post("interact", {
        profile: { name, saveChanges: true },
      }).expect(200);
      const path = "browser/" + id + "/execute";
      try {
        expect((await get("interact")).body.sessions).toContainEqual(
          expect.objectContaining({ id }),
        );
        await api
          .post("/v2/" + path)
          .set("Authorization", other)
          .send({ code: "page.title()" })
          .expect(404);
        await post(path, { code: "unknown command" }).expect(422);
        await post(path, {
          actions: [{ type: "goto", url: "file:///invalid" }],
        }).expect(400);
        await post(path, {
          code: "await page.goto('" + TEST_SUITE_WEBSITE + "')",
          language: "node",
        }).expect(200);
        expect(
          (
            await post("interact/" + id + "/execute", {
              code: "agent-browser snapshot",
              language: "bash",
            }).expect(200)
          ).body.stdout,
        ).toContain("Smartcrawl");
      } finally {
        await remove("browser/" + id).expect(200);
      }
      await post(path, { code: "page.title()" }).expect(404);
      expect((await get("browser/profiles")).body.profiles).toContainEqual(
        expect.objectContaining({ name }),
      );
      await remove("interact/profiles/" + name).expect(200);
      const second = await post("browser", {}).expect(200);
      await remove("interact/" + second.body.id).expect(200);
    },
    scrapeTimeout,
  );
  it(
    "can reopen an owned scrape but not another team's scrape",
    async () => {
      const page = await post("scrape", {
        url: TEST_SUITE_WEBSITE + "/?browser=" + randomUUID(),
      }).expect(200);
      const path = "scrape/" + page.body.data.metadata.scrapeId + "/interact";
      await api
        .post("/v2/" + path)
        .set("Authorization", other)
        .send({ code: "page.title()" })
        .expect(404);
      expect(
        (await post(path, { code: "agent-browser snapshot" }).expect(200)).body
          .stdout,
      ).toContain("Smartcrawl");
      await remove(path).expect(200);
    },
    scrapeTimeout,
  );
});
