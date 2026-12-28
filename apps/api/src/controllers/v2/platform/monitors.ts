import { createHash, randomUUID } from "node:crypto";
import { defaultRepeatStrategy } from "bullmq";
import { z } from "zod";
import { createWebhookSender, WebhookEvent } from "../../../services/webhook";
import { createWebhookSchema } from "../../../services/webhook/schema";
import { dispatch } from "../../../services/local-dispatch";
import { db, decode, endpoint, Failure, key, now, pageQuery, unsupported, url, uuid } from "./http";
import { jobs } from "./jobs";
import { hasModel, reserveModelCall } from "./agents";
import { judgeChange, whileActive } from "../../../lib/agent-inference";
import { getModel } from "../../../lib/generic-ai";

const name = z.string().trim().min(1).max(160);
const schedule = z.strictObject({
  cron: z.string().trim().max(100).optional(),
  text: z.string().trim().max(100).optional(),
  timezone: z.string().max(64).default("UTC"),
});
function expression(text: string) {
  const s = text.toLowerCase().replace(/\s+/g, " ");
  if (s === "daily") return "0 0 * * *";
  if (s === "hourly") return "0 * * * *";
  if (s === "weekly") return "0 0 * * 1";
  const match = /^every (\d{1,2}) (minute|hour)s?(?: starting at :(\d{2}))?$/.exec(s);
  if (match) {
    const step = Number(match[1]),
      offset = Number(match[3] ?? 0);
    if (match[2] === "hour" && !match[3] && step >= 1 && step <= 23)
      return "0 */" + step + " * * *";
    if (match[2] === "minute" && step >= 5 && step <= 59 && offset < step)
      return (offset ? offset + "-59" : "*") + "/" + step + " * * * *";
  }
  const daily = /^daily at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(s);
  if (daily) {
    const h = Number(daily[1]),
      m = Number(daily[2] ?? 0);
    if (m < 60 && (daily[3] ? h >= 1 && h <= 12 : h < 24))
      return m + " " + (daily[3] ? (h % 12) + (daily[3] === "pm" ? 12 : 0) : h) + " * * *";
  }
  throw new Failure(400, "Use a five-field cron expression or a supported interval");
}

export function normalizeSchedule(input: z.infer<typeof schedule>) {
  if (Boolean(input.cron) === Boolean(input.text)) throw new Failure(400, "Specify one schedule");
  const cron = (input.cron || expression(input.text!)).replace(/\s+/g, " ");
  try {
    const fields = cron.split(" ");
    if (fields.length !== 5 || !fields.every((field) => /^[\w*,/-]+$/.test(field)))
      throw new Error();
    new Intl.DateTimeFormat("en", { timeZone: input.timezone });
    const next = defaultRepeatStrategy(Date.now(), {
      pattern: cron,
      tz: input.timezone,
    });
    if (!next) throw new Error();
    // Validate the actual gap across hour boundaries, including comma lists.
    let previous = next;
    for (let n = 0; n < 13; n++) {
      const t = defaultRepeatStrategy(previous, {
        pattern: cron,
        tz: input.timezone,
      });
      if (!t || t - previous < 300000) throw new Error();
      previous = t;
    }
    return { cron, timezone: input.timezone };
  } catch {
    throw new Failure(400, "Invalid schedule. Leave at least 5 minutes between checks");
  }
}
const scrapeOptions = z.strictObject({
  onlyMainContent: z.boolean().optional(),
  includeTags: z.array(name).max(30).optional(),
  excludeTags: z.array(name).max(30).optional(),
  waitFor: z.int().min(0).max(5000).optional(),
  formats: z.array(z.literal("markdown")).length(1).optional(),
});
const domains = z.array(name).max(20).optional();
const target = z.discriminatedUnion("type", [
  z.strictObject({
    id: uuid.optional(),
    type: z.literal("scrape"),
    urls: z.array(url).min(1).max(10),
    scrapeOptions: scrapeOptions.optional(),
  }),
  z.strictObject({
    id: uuid.optional(),
    type: z.literal("crawl"),
    url,
    crawlOptions: z
      .strictObject({
        limit: z.int().min(1).max(10).default(5),
        maxDiscoveryDepth: z.int().min(0).max(5).optional(),
        includePaths: domains,
        excludePaths: domains,
      })
      .prefault({}),
    scrapeOptions: scrapeOptions.optional(),
  }),
  z.strictObject({
    id: uuid.optional(),
    type: z.literal("search"),
    queries: z.array(z.string().trim().min(1).max(256)).min(1).max(10),
    maxResults: z.int().min(1).max(10).default(5),
    includeDomains: domains,
    excludeDomains: domains,
  }),
]);
const input = z.strictObject({
  name,
  schedule,
  targets: z.array(target).min(1).max(10),
  retentionDays: z.int().min(1).max(365).default(30),
  webhook: createWebhookSchema(["monitor.page", "monitor.check.completed"]).optional(),
  notification: z.unknown().optional(),
  goal: z.string().trim().min(1).max(2000).optional(),
  judgeEnabled: z.boolean().optional(),
  origin: z.string().max(128).optional(),
  integration: z.string().max(128).optional(),
});
const patch = input.partial().extend({
  retentionDays: z.int().min(1).max(365).optional(),
  status: z.enum(["paused", "active"]).optional(),
});
const summary = z.object({
  totalPages: z.number(),
  new: z.number(),
  same: z.number(),
  changed: z.number(),
  removed: z.number(),
  error: z.number(),
});
const monitor = input.extend({
  id: uuid,
  status: z.enum(["active", "paused"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastRunAt: z.string().nullable(),
  lastCheckSummary: summary.nullable(),
});
type Monitor = z.infer<typeof monitor>;
const page = z.object({
  targetId: uuid,
  url: z.string(),
  hash: z.string(),
  sample: z.string(),
  currentScrapeId: z.string().optional(),
});
type Page = z.infer<typeof page>;
const check = z.object({
  id: uuid,
  monitorId: uuid,
  status: z.enum(["queued", "running", "completed", "failed", "partial", "skipped_overlap"]),
  trigger: z.enum(["scheduled", "manual"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  summary: summary.optional(),
  error: z.string().optional(),
  pages: z.array(z.record(z.string(), z.unknown())),
});
type Check = z.infer<typeof check>;
const root = (team: string) => key(team, "monitor");
const prefix = (team: string, id: string) => root(team) + ":" + id;
const get = async (team: string, id: string) =>
  decode(monitor, await db().hget(root(team), uuid.parse(id)));
const scheduler = (id: string) => "schedule-" + id;
function validate(row: Monitor) {
  if (row.notification) unsupported("Email and Slack delivery");
  if (row.judgeEnabled && !row.goal) throw new Failure(400, "Supply a goal for monitor judging");
  if (row.goal && row.judgeEnabled !== false && !hasModel())
    throw new Failure(503, "Configure an AI provider for monitor judging", "LLM_NOT_CONFIGURED");
  if (row.webhook) url.parse(row.webhook.url);
  row.schedule = normalizeSchedule(row.schedule);
  const ids = new Set<string>();
  let total = 0;
  for (const t of row.targets) {
    t.id ??= randomUUID();
    if (ids.has(t.id)) throw new Failure(400, "Duplicate target ID");
    ids.add(t.id);
    total +=
      t.type === "scrape"
        ? t.urls.length
        : t.type === "crawl"
          ? t.crawlOptions.limit
          : t.maxResults * t.queries.length;
  }
  if (total > 10 || JSON.stringify(row).length > 65536)
    throw new Failure(400, "Monitor exceeds local capacity");
  return row;
}
async function present(team: string, m: Monitor) {
  const [next, currentCheckId] = await Promise.all([
    jobs().getJobScheduler(scheduler(m.id)),
    db().get(prefix(team, m.id) + ":running"),
  ]);
  return {
    ...m,
    nextRunAt: next?.next && m.status === "active" ? new Date(next.next).toISOString() : null,
    currentCheckId,
  };
}
async function save(team: string, m: Monitor, previous?: Monitor) {
  m = monitor.parse(m);
  const limit = await db().eval(
    "local old=redis.call('HGET',KEYS[1],ARGV[1]); if (old or '')~=ARGV[2] then return 0 end; if not old and redis.call('HLEN',KEYS[1])>=50 then return -1 end; redis.call('HSET',KEYS[1],ARGV[1],ARGV[3]);return 1",
    1,
    root(team),
    m.id,
    previous ? JSON.stringify(previous) : "",
    JSON.stringify(m),
  );
  if (limit !== 1)
    throw new Failure(
      409,
      limit === -1 ? "Monitor capacity reached" : "Monitor changed. Retry the request",
      "CONFLICT",
    );
  try {
    if (m.status === "active") {
      await jobs().upsertJobScheduler(
        scheduler(m.id),
        { pattern: m.schedule.cron, tz: m.schedule.timezone },
        { name: "monitor", data: { team, id: m.id } },
      );
    } else {
      await jobs().removeJobScheduler(scheduler(m.id));
    }
  } catch (error) {
    if (previous) await db().hset(root(team), m.id, JSON.stringify(previous));
    else await db().hdel(root(team), m.id);
    throw error;
  }
  return { success: true, data: await present(team, m) };
}

export const createMonitor = endpoint(async (req, team) => {
  const data = input.parse(req.body);
  const createdAt = now();
  return save(
    team,
    validate({
      ...data,
      id: randomUUID(),
      status: "active",
      createdAt,
      updatedAt: createdAt,
      lastRunAt: null,
      lastCheckSummary: null,
    }),
  );
});
export const listMonitors = endpoint(async (req, team) => {
  const { offset, limit } = pageQuery.parse(req.query);
  const rows = (await db().hvals(root(team)))
    .map((r) => decode(monitor, r))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    success: true,
    data: await Promise.all(rows.slice(offset, offset + limit).map((m) => present(team, m))),
  };
});
export const readMonitor = endpoint(async (req, team) => ({
  success: true,
  data: await present(team, await get(team, uuid.parse(req.params.id))),
}));
export const updateMonitor = endpoint(async (req, team) => {
  const old = await get(team, uuid.parse(req.params.id));
  const m = monitor.parse({
    ...old,
    ...patch.parse(req.body),
    updatedAt: now(),
  });
  return save(team, validate(m), old);
});
export const deleteMonitor = endpoint(async (req, team) => {
  const { id } = await get(team, uuid.parse(req.params.id));
  const base = prefix(team, id);
  await jobs().removeJobScheduler(scheduler(id));
  await db().hdel(root(team), id);
  const checks = await db().zrange(base, 0, -1);
  await db().del(base, base + ":prior", base + ":running", ...checks.map((c) => base + ":" + c));
  return { success: true };
});

function fresh(id: string, manual: boolean): Check {
  const createdAt = now();
  return {
    id: randomUUID(),
    monitorId: id,
    status: "queued",
    trigger: manual ? "manual" : "scheduled",
    createdAt,
    updatedAt: createdAt,
    startedAt: null,
    finishedAt: null,
    pages: [],
  };
}
const overview = ({ pages: _, ...info }: Check) => info;
async function persist(team: string, m: Monitor, c: Check) {
  c.updatedAt = now();
  const base = prefix(team, m.id);
  const retention = m.retentionDays * 86400;
  // Save only while the parent exists. Bound history even on a five-minute schedule.
  await db().eval(
    "if redis.call('HEXISTS',KEYS[1],ARGV[1])==0 then return 0 end " +
      "redis.call('SET',KEYS[2]..':'..ARGV[2],ARGV[3],'EX',ARGV[4]); " +
      "redis.call('ZADD',KEYS[2],ARGV[5],ARGV[2]);redis.call('EXPIRE',KEYS[2],ARGV[4]); " +
      "local old=redis.call('ZRANGE',KEYS[2],0,-101);for _,v in ipairs(old) do redis.call('DEL',KEYS[2]..':'..v);redis.call('ZREM',KEYS[2],v) end;return 1",
    2,
    root(team),
    base,
    m.id,
    c.id,
    JSON.stringify(c),
    retention,
    Date.parse(c.createdAt),
  );
}
export const triggerMonitor = endpoint(async (req, team) => {
  const m = await get(team, uuid.parse(req.params.id));
  const c = fresh(m.id, true);
  const base = prefix(team, m.id);
  if (!(await db().set(base + ":running", c.id, "EX", 240, "NX")))
    throw new Failure(409, "Monitor already running", "MONITOR_BUSY");
  try {
    await persist(team, m, c);
    await jobs().add("monitor", { team, id: m.id, check: c.id }, { jobId: c.id });
  } catch (e) {
    await db().del(base + ":running");
    throw e;
  }
  return { success: true, id: c.id, data: overview(c) };
});
export const listChecks = endpoint(async (req, team) => {
  const m = await get(team, uuid.parse(req.params.id));
  const { limit, offset, status } = pageQuery
    .extend({ status: check.shape.status.optional() })
    .parse(req.query);
  const base = prefix(team, m.id);
  const ids = await db().zrevrange(base, 0, 99);
  const rows = ids.length ? await db().mget(...ids.map((id) => base + ":" + id)) : [];
  return {
    success: true,
    data: rows
      .flatMap((v) => (v ? [overview(decode(check, v))] : []))
      .filter((v) => !status || v.status === status)
      .slice(offset, offset + limit),
  };
});
export const readCheck = endpoint(async (req, team) => {
  const m = await get(team, uuid.parse(req.params.id));
  const id = uuid.parse(req.params.checkId);
  const c = decode(check, await db().get(prefix(team, m.id) + ":" + id));
  const { limit, skip, status } = pageQuery
    .extend({
      skip: z.coerce.number().int().min(0).default(0),
      status: z.enum(["new", "same", "changed", "removed", "error"]).optional(),
    })
    .parse(req.query);
  const pages = c.pages.filter((p) => !status || p.status === status);
  const next =
    skip + limit < pages.length
      ? req.baseUrl +
        req.path +
        "?skip=" +
        (skip + limit) +
        "&limit=" +
        limit +
        (status ? "&status=" + status : "")
      : undefined;
  return {
    success: true,
    data: { ...c, pages: pages.slice(skip, skip + limit), next },
    next,
  };
});

const document = z.object({
  markdown: z.string().optional(),
  metadata: z
    .object({
      scrapeId: z.string().optional(),
      sourceURL: z.string().optional(),
      url: z.string().optional(),
    })
    .optional(),
});
async function collect(team: string, m: Monitor, signal: AbortSignal) {
  const pages = new Map<string, Page>(),
    errors: {
      targetId: string;
      url: string;
      error: string;
      status: "error";
    }[] = [];
  function record(id: string, source: string, text: string, scrapeId?: string) {
    const content = text.trim().replace(/\s+/g, " ");
    const row = {
      targetId: id,
      url: source,
      hash: createHash("sha256").update(content).digest("hex"),
      sample: content.slice(0, 2048),
      currentScrapeId: scrapeId,
    };
    pages.set(id + ":" + source, row);
  }
  for (const t of m.targets) {
    const id = uuid.parse(t.id);
    const inputs = t.type === "scrape" ? t.urls : t.type === "search" ? t.queries : [t.url];
    for (const source of inputs) {
      try {
        signal.throwIfAborted();
        if (t.type === "scrape") {
          const r = z
            .object({ data: document })
            .parse(
              await dispatch(
                team,
                "/v2/scrape",
                { ...t.scrapeOptions, url: source, maxAge: 0 },
                signal,
              ),
            );
          record(id, source, r.data.markdown ?? "", r.data.metadata?.scrapeId);
        } else if (t.type === "search") {
          const r = z
            .object({
              data: z.object({
                web: z
                  .array(
                    z.object({
                      url: z.string(),
                      title: z.string().optional(),
                      description: z.string().optional(),
                    }),
                  )
                  .optional(),
              }),
            })
            .parse(
              await dispatch(
                team,
                "/v2/search",
                {
                  query: source,
                  limit: t.maxResults,
                  includeDomains: t.includeDomains,
                  excludeDomains: t.excludeDomains,
                },
                signal,
              ),
            );
          for (const item of r.data.web ?? [])
            record(id, item.url, [item.title, item.description].join(" "));
        } else {
          const started = z.object({ id: uuid }).parse(
            await dispatch(
              team,
              "/v2/crawl",
              {
                ...t.crawlOptions,
                url: source,
                scrapeOptions: { ...t.scrapeOptions, maxAge: 0 },
              },
              signal,
            ),
          );
          for (;;) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            signal.throwIfAborted();
            const r = z
              .object({
                status: z.string(),
                data: z.array(document).optional(),
              })
              .parse(await dispatch(team, "/v2/crawl/" + started.id, undefined, signal));
            if (r.status === "failed" || r.status === "cancelled") throw new Error();
            if (r.status !== "completed") continue;
            for (const doc of r.data ?? [])
              record(
                id,
                doc.metadata?.sourceURL ?? doc.metadata?.url ?? source,
                doc.markdown ?? "",
                doc.metadata?.scrapeId,
              );
            break;
          }
        }
      } catch {
        errors.push({
          targetId: id,
          url: source,
          status: "error",
          error: "Target unavailable",
        });
      }
    }
  }
  return { pages, errors };
}

export async function runCheck(team: string, id: string, checkId?: string) {
  const base = prefix(team, id);
  const row = await db().hget(root(team), id);
  if (!row) return;
  const m = decode(monitor, row);
  if (!checkId && m.status !== "active") return;
  const c = checkId ? decode(check, await db().get(base + ":" + checkId)) : fresh(id, false);
  if (c.finishedAt) return;
  if (!checkId && !(await db().set(base + ":running", c.id, "EX", 240, "NX"))) {
    c.status = "skipped_overlap";
    c.finishedAt = now();
    await persist(team, m, c);
    return;
  }
  if ((await db().get(base + ":running")) !== c.id) {
    c.status = "failed";
    c.error = "Run lease expired";
    c.finishedAt = now();
    await persist(team, m, c);
    return;
  }
  try {
    c.status = "running";
    c.startedAt = now();
    await persist(team, m, c);
    const prior = decode(z.array(page), (await db().get(base + ":prior")) ?? "[]");
    const previous = new Map(prior.map((p) => [p.targetId + ":" + p.url, p]));
    const signal = AbortSignal.timeout(180000);
    const { pages, errors } = await collect(team, m, signal);
    if (!(await db().hexists(root(team), id))) return;
    const result = {
      totalPages: 0,
      new: 0,
      same: 0,
      changed: 0,
      removed: 0,
      error: errors.length,
    };
    const sender = m.webhook
      ? await createWebhookSender({
          teamId: team,
          jobId: c.id,
          webhook: m.webhook,
          v0: false,
        })
      : null;
    const results = new Set([...pages.keys(), ...previous.keys()]);
    for (const k of results) {
      const old = previous.get(k),
        item = pages.get(k);
      const source = item ?? old!;
      // A fetch failure is not evidence of a page removal.
      if (!item && errors.some((e) => e.targetId === source.targetId)) {
        pages.set(k, source);
        continue;
      }
      const status = !item ? "removed" : !old ? "new" : old.hash === item.hash ? "same" : "changed";
      result[status]++;
      let judgment: Awaited<ReturnType<typeof judgeChange>> | undefined;
      let judgmentError: string | undefined;
      const goal = m.goal;
      if (status !== "same" && goal && m.judgeEnabled !== false) {
        try {
          signal.throwIfAborted();
          if (!hasModel()) judgmentError = "LLM_NOT_CONFIGURED";
          else if (!(await reserveModelCall(team))) judgmentError = "MODEL_LIMIT";
          else {
            if ((await db().hget(root(team), id)) !== row) return;
            judgment = await whileActive(signal,
              async () => (await db().hget(root(team), id)) === row,
              active => judgeChange(getModel("gpt-4o-mini", undefined, {teamId:team}),
                goal, source.url, old?.sample ?? null, item?.sample ?? null, active));
          }
        } catch {
          judgmentError = "JUDGMENT_UNAVAILABLE";
        }
        if ((await db().hget(root(team), id)) !== row) return;
      }
      const entry = {
        monitorId: id,
        checkId: c.id,
        url: source.url,
        targetId: source.targetId,
        status,
        currentScrapeId: item?.currentScrapeId,
        previousScrapeId: old?.currentScrapeId,
        judgment,
        judgmentError,
        isMeaningful: judgment?.meaningful ?? null,
        diff:
          status === "changed" ? { text: "- " + old?.sample + "\n+ " + item?.sample } : undefined,
      };
      c.pages.push({ ...entry, id: randomUUID(), createdAt: now() });
      if (sender && status !== "same")
        await sender.send(WebhookEvent.MONITOR_PAGE, {
          success: true,
          data: [entry],
        });
    }
    c.pages.push(...errors.map((e) => ({ ...e, id: randomUUID(), createdAt: now() })));
    result.totalPages = c.pages.length;
    c.summary = result;
    c.status = errors.length
      ? errors.length === result.totalPages
        ? "failed"
        : "partial"
        : c.pages.some(p => p.judgmentError) ? "partial" : "completed";
    const latest = await get(team, id);
    latest.lastCheckSummary = result;
    latest.lastRunAt = now();
    await db().eval(
      "if redis.call('HGET',KEYS[1],ARGV[1])==ARGV[2] then redis.call('HSET',KEYS[1],ARGV[1],ARGV[3]);redis.call('SET',KEYS[2],ARGV[4],'EX',ARGV[5]);return 1 end;return 0",
      2,
      root(team),
      base + ":prior",
      id,
      row,
      JSON.stringify(latest),
      JSON.stringify([...pages.values()]),
      m.retentionDays * 86400,
    );
    if (sender)
      await sender.send(WebhookEvent.MONITOR_CHECK_COMPLETED, {
        success: c.status !== "failed",
        data: [{ monitorId: id, checkId: c.id, status: c.status, summary: result }],
      });
  } catch {
    c.status = "failed";
    c.error = "Monitor check failed";
  } finally {
    c.finishedAt = now();
    await persist(team, m, c);
    await db().eval(
      "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end;return 0",
      1,
      base + ":running",
      c.id,
    );
  }
}
