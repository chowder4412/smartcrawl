import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import { redisEvictConnection as redis } from "../../services/redis";
import { logger } from "../../lib/logger";
import type { RequestWithAuth } from "./types";

const endpoints = z.enum([
  "scrape",
  "parse",
  "map",
  "crawl",
  "batch_scrape",
  "search",
]);
const activity = z.object({
  id: z.string(),
  endpoint: endpoints,
  created_at: z.string(),
});
const keyFor = (team: string) =>
  "smartcrawl:activity:" + encodeURIComponent(team);
const retention = 7 * 86400;

// Keep only a bounded, team-scoped index. Never persist submitted URLs or queries here.
export async function rememberJob(
  team: string,
  endpoint: z.infer<typeof endpoints>,
  id: string,
  zdr?: boolean,
) {
  if (zdr) return;
  const key = keyFor(team);
  const item = JSON.stringify({
    id,
    endpoint,
    created_at: new Date().toISOString(),
  });
  try {
    await redis
      .multi()
      .lpush(key, item)
      .ltrim(key, 0, 999)
      .expire(key, retention)
      .exec();
  } catch {
    logger.warn("Local activity index unavailable");
  }
}

export async function recentJobs(team: string) {
  const rows = await redis.lrange(keyFor(team), 0, 999);
  const cutoff = Date.now() - retention * 1000;
  return rows
    .map(row => activity.parse(JSON.parse(row)))
    .filter(row => Date.parse(row.created_at) >= cutoff);
}

const querySchema = z.object({
  endpoint: endpoints.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(128).optional(),
});

export async function activityController(req: RequestWithAuth, res: Response) {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success)
    return res
      .status(400)
      .json({ success: false, error: "Invalid activity query" });
  const { endpoint, limit, cursor } = parsed.data;
  const jobs = (await recentJobs(req.auth.team_id)).filter(
    item => !endpoint || item.endpoint === endpoint,
  );
  const start = cursor ? jobs.findIndex(item => item.id === cursor) + 1 : 0;
  if (cursor && !start)
    return res
      .status(400)
      .json({ success: false, error: "Invalid or expired cursor" });
  const data = jobs
    .slice(start, start + limit)
    .map(item => ({ ...item, api_version: "v2", target: null }));
  const more = start + data.length < jobs.length;
  return res.json({
    success: true,
    data,
    has_more: more,
    cursor: more ? data.at(-1)?.id : null,
  });
}

const reason = z.string().max(1000).optional();
const labels = z.array(z.string().trim().min(1).max(100)).max(20);
const feedback = z
  .strictObject({
    endpoint: z.enum(["scrape", "parse", "map", "search"]),
    jobId: z.uuid(),
    rating: z.enum(["good", "partial", "bad"]),
    note: z.string().trim().min(1).max(4000).optional(),
    issues: labels.optional(),
    tags: labels.optional(),
    objective: z.string().max(2000).optional(),
    url: z.url().max(4096).optional(),
    pageNumbers: z.array(z.int().positive()).max(100).optional(),
    valuableSources: z
      .array(z.strictObject({ url: z.url().max(4096), reason }))
      .max(50)
      .optional(),
    valuableResults: z
      .array(
        z.strictObject({
          source: z.enum(["web", "images", "news"]),
          position: z.int().min(1).max(100),
          reason,
        }),
      )
      .max(50)
      .optional(),
    missingContent: z
      .array(
        z.strictObject({
          topic: z.string().min(1).max(200),
          description: z.string().max(2000).optional(),
        }),
      )
      .max(20)
      .optional(),
    querySuggestions: z.string().trim().min(1).max(2000).optional(),
    origin: z.string().max(128).optional(),
    integration: z.string().max(128).nullish(),
    externalRequestId: z.string().max(128).optional(),
  })
  .refine(
    input =>
      !!(
        input.note ||
        input.issues?.length ||
        input.url ||
        input.pageNumbers?.length ||
        input.valuableSources?.length ||
        input.valuableResults?.length ||
        input.missingContent?.length ||
        input.querySuggestions
      ),
  );

export async function feedbackController(
  req: RequestWithAuth<{ jobId?: string }, unknown, Record<string, unknown>>,
  res: Response,
) {
  if (req.acuc?.flags?.searchFeedbackOptOut || req.ctx?.zeroDataRetention) {
    return res.status(403).json({
      success: false,
      code: "TEAM_OPTED_OUT",
      error: "Feedback storage is disabled",
    });
  }
  const parsed = feedback.safeParse(
    req.params.jobId
      ? { ...req.body, endpoint: "search", jobId: req.params.jobId }
      : req.body,
  );
  if (!parsed.success)
    return res
      .status(400)
      .json({ success: false, error: "Invalid or incomplete feedback" });
  const { endpoint, jobId } = parsed.data;
  const team = req.auth.team_id;
  if (
    !(await recentJobs(team)).some(
      job => job.id === jobId && job.endpoint === endpoint,
    )
  ) {
    return res
      .status(404)
      .json({ success: false, error: "No matching recent job" });
  }
  const key = keyFor(team) + ":feedback:" + endpoint + ":" + jobId;
  const result = await redis.eval(
    "local isNew = redis.call('HSETNX', KEYS[1], 'id', ARGV[1]) " +
      "redis.call('HSET', KEYS[1], 'feedback', ARGV[2]) " +
      "redis.call('EXPIRE', KEYS[1], ARGV[3]) " +
      "return {redis.call('HGET', KEYS[1], 'id'), isNew}",
    1,
    key,
    randomUUID(),
    JSON.stringify(parsed.data),
    retention,
  );
  const [feedbackId, created] = z.tuple([z.string(), z.number()]).parse(result);
  return res.json({
    success: true,
    feedbackId,
    alreadySubmitted: created === 0,
    creditsRefunded: 0,
  });
}
