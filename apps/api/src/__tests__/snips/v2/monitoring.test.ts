import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  describeIf,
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
