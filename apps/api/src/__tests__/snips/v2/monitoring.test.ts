import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  describeIf,
  HAS_AI,
  TEST_API_URL,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
} from "../lib";
import { scrapeTimeout } from "./lib";

const http = request(TEST_API_URL);
const owner = "Bearer " + process.env.TEST_API_KEY;
const other = "Bearer " + process.env.TEST_OTHER_KEY;
const auth = (path: string) => http.get(path).set("Authorization", owner);
const url = TEST_SUITE_WEBSITE + "/?id=" + randomUUID();

describeIf(TEST_SELF_HOST && process.env.TEST_KEYED_SERVER === "true")(
  "Scheduled monitors",
  () => {
    const payload = {
      name: "Site",
      schedule: { text: "every 30 minutes" },
      targets: [{ type: "scrape", urls: [url] }],
    };
    it(
      "refuses invalid cron, timezones, invalid targets and unauthenticated creation",
      async () => {
        await http.post("/v2/monitor").send(payload).expect(401);
        for (const change of [
          { schedule: { cron: "* * * * *" } },
          { schedule: { cron: "0 * * * *", timezone: "Nowhere" } },
          { targets: [] },
          { judgeEnabled: true },
          { targets: [{ type: "scrape", urls: ["file:///no"] }] },
        ]) {
          await http
            .post("/v2/monitor")
            .set("Authorization", owner)
            .send({ ...payload, ...change })
            .expect(400);
        }
      },
      scrapeTimeout,
    );
    it(
      "retries a temporary receiver failure using the same webhook ID",
      async () => {
        const received: string[] = [];
        const receiver = createServer((req, res) => {
          let text = "";
          req.setEncoding("utf8");
          req.on("data", s => {
            text += s;
          });
          req.on("end", () => {
            received.push(text);
            res.writeHead(received.length === 1 ? 503 : 204).end();
          });
        });
        receiver.listen(0, "127.0.0.1");
        await once(receiver, "listening");
        let base = "";
        try {
          const webhook = {
            url:
              "http://127.0.0.1:" +
              (receiver.address() as AddressInfo).port +
              "/events",
            events: ["monitor.check.completed"],
          };
          const created = await http
            .post("/v2/monitor")
            .set("Authorization", owner)
            .send({ ...payload, webhook })
            .expect(200);
          base = "/v2/monitor/" + created.body.data.id;
          const run = await http
            .post(base + "/run")
            .set("Authorization", owner)
            .send({})
            .expect(200);
          await expect
            .poll(() => received.length, {
              timeout: scrapeTimeout / 2,
              interval: 250,
            })
            .toBe(2);
          expect(received[0]).toBe(received[1]);
          expect(JSON.parse(received[1])).toMatchObject({
            success: true,
            type: "monitor.check.completed",
            id: run.body.id,
            webhookId: expect.any(String),
          });
        } finally {
          receiver.close();
          if (base)
            await http.delete(base).set("Authorization", owner).expect(200);
        }
      },
      scrapeTimeout,
    );
    it.skipIf(HAS_AI || !!process.env.OPENAI_BASE_URL)(
      "refuses judging without a model",
      async () => {
        const res = await http
          .post("/v2/monitor")
          .set("Authorization", owner)
          .send({
            ...payload,
            judgeEnabled: true,
            goal: "Track project changes",
          })
          .expect(503);
        expect(res.body.code).toBe("LLM_NOT_CONFIGURED");
      },
    );
    it.skipIf(!HAS_AI)(
      "applies an explicit goal to the initial observation",
      async () => {
        const res = await http
          .post("/v2/monitor")
          .set("Authorization", owner)
          .send({
            ...payload,
            judgeEnabled: true,
            goal: "Flag any mention of Smartcrawl",
          })
          .expect(200);
        const base = "/v2/monitor/" + res.body.data.id;
        try {
          const run = await http
            .post(base + "/run")
            .set("Authorization", owner)
            .send({})
            .expect(200);
          const path = base + "/checks/" + run.body.id;
          await expect
            .poll(async () => (await auth(path).expect(200)).body.data.status, {
              timeout: scrapeTimeout / 2,
              interval: 1000,
            })
            .toBe("completed");
          expect((await auth(path)).body.data.pages[0].judgment).toMatchObject({
            meaningful: expect.any(Boolean),
            reason: expect.any(String),
          });
        } finally {
          await http.delete(base).set("Authorization", owner).expect(200);
        }
      },
      scrapeTimeout,
    );
    it(
      "runs an actual scheduled crawl without a manual trigger",
      async () => {
        const minute = new Date(Date.now() + 65000).getUTCMinutes();
        const created = await http
          .post("/v2/monitor")
          .set("Authorization", owner)
          .send({
            name: "Cron smoke",
            schedule: { cron: minute + " * * * *", timezone: "UTC" },
            targets: [{ type: "crawl", url, crawlOptions: { limit: 1 } }],
          })
          .expect(200);
        const path = "/v2/monitor/" + created.body.data.id;
        try {
          const delay = Date.parse(created.body.data.nextRunAt) - Date.now();
          expect(delay).toBeLessThan(66000);
          await new Promise(resolve => setTimeout(resolve, Math.max(0, delay)));
          await expect
            .poll(
              async () =>
                (await auth(path + "/checks").expect(200)).body.data[0],
              { interval: 1000, timeout: scrapeTimeout - 68000 },
            )
            .toMatchObject({
              trigger: "scheduled",
              status: "completed",
              summary: { new: 1 },
            });
        } finally {
          await http.delete(path).set("Authorization", owner).expect(200);
        }
      },
      scrapeTimeout,
    );
    it(
      "schedules, pauses, compares two real scrapes, isolates history and deletes",
      async () => {
        const created = await http
          .post("/v2/monitor")
          .set("Authorization", owner)
          .send(payload)
          .expect(200);
        const { id, nextRunAt } = created.body.data;
        expect(Date.parse(nextRunAt)).toBeGreaterThan(Date.now() - 1000);
        const base = "/v2/monitor/" + id;
        try {
          await http.get(base).set("Authorization", other).expect(404);
          await http
            .post(base + "/run")
            .set("Authorization", other)
            .expect(404);
          expect((await auth("/v2/monitor")).body.data).toContainEqual(
            expect.objectContaining({ id }),
          );
          expect((await auth(base)).body.data.schedule.cron).toBe(
            "*/30 * * * *",
          );
          await http
            .patch(base)
            .set("Authorization", owner)
            .send({ status: "paused" })
            .expect(200);
          expect((await auth(base)).body.data.nextRunAt).toBeNull();
          await http
            .patch(base)
            .set("Authorization", owner)
            .send({ status: "active" })
            .expect(200);
          for (const expected of ["new", "same"]) {
            const run = await http
              .post(base + "/run")
              .set("Authorization", owner)
              .send({})
              .expect(200);
            const check = base + "/checks/" + run.body.id;
            await http.get(check).set("Authorization", other).expect(404);
            await expect
              .poll(
                async () => (await auth(check).expect(200)).body.data.status,
                { timeout: scrapeTimeout / 3, interval: 500 },
              )
              .toBe("completed");
            const row = (await auth(check)).body.data;
            expect(row.pages[0].status).toBe(expected);
            expect(row.summary[expected]).toBe(1);
          }
          expect(
            (await auth(base + "/checks?status=completed")).body.data,
          ).toHaveLength(2);
        } finally {
          await http.delete(base).set("Authorization", owner).expect(200);
        }
        await auth(base).expect(404);
      },
      scrapeTimeout,
    );
  },
);
