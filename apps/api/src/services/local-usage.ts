import type { BillingModule } from "../service/modules";
import type { RequestWithAuth } from "../controllers/v2/types";
import type { Response } from "express";

function period(team: string, offset = 0, now = new Date()) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() - offset;
  const startDate = new Date(Date.UTC(year, month, 1)).toISOString();
  const endDate = new Date(Date.UTC(year, month + 1, 1)).toISOString();
  const key =
    "smartcrawl:usage:" +
    encodeURIComponent(team) +
    ":" +
    startDate.slice(0, 7);
  return { startDate, endDate, key };
}

// The entry point must remain free of config and Redis side effects.
export function localUsageBilling(): BillingModule {
  return {
    async authorize() {
      return { ok: true };
    },
    async charge(event) {
      if (event.kind !== "scrape" || !event.document) return undefined;
      const { config } = await import("../config.js");
      if (!config.LOCAL_USAGE_METERING) return undefined;
      const { redisRateLimitClient: redis } = await import("./redis.js");
      const { key } = period(event.ctx.teamId);
      const tokens = event.costTracking.calls.reduce(
        (sum, call) =>
          sum + (call.tokens?.input ?? 0) + (call.tokens?.output ?? 0),
        0,
      );
      const bucket = String(event.ctx.apiKeyId ?? "local");
      // A queue retry of an already recorded job must not add a second unit.
      await redis.eval(
        "if redis.call('SET', KEYS[2], '1', 'EX', 86400, 'NX') then " +
          "redis.call('HINCRBY', KEYS[1], 'credits:' .. ARGV[1], 1) " +
          "redis.call('HINCRBY', KEYS[1], 'tokens:' .. ARGV[1], ARGV[2]) " +
          "redis.call('EXPIRE', KEYS[1], 34560000) end return 1",
        2,
        key,
        key + ":job:" + event.jobId,
        bucket,
        tokens,
      );
      return 1;
    },
  };
}

export function usageController(
  unit: "credits" | "tokens",
  historical = false,
) {
  return async (req: RequestWithAuth, res: Response) => {
    const { config } = await import("../config.js");
    const { redisRateLimitClient: redis } = await import("./redis.js");
    const now = new Date();
    const periods: Record<string, string | number>[] = [];
    let used = 0;
    for (let offset = 0; offset < (historical ? 12 : 1); offset++) {
      const { key, startDate, endDate } = period(req.auth.team_id, offset, now);
      const usage = config.LOCAL_USAGE_METERING ? await redis.hgetall(key) : {};
      let total = 0;
      for (const [field, value] of Object.entries(usage)) {
        if (!field.startsWith(unit + ":")) continue;
        total += Number(value);
        if (req.query.byApiKey === "true") {
          periods.push({
            startDate,
            endDate,
            apiKey: field.slice(unit.length + 1),
            [unit + "Used"]: Number(value),
          });
        }
      }
      if (!offset) used = total;
      if (req.query.byApiKey !== "true")
        periods.push({ startDate, endDate, [unit + "Used"]: total });
    }
    if (historical) return res.json({ success: true, periods });
    const { startDate, endDate } = period(req.auth.team_id, 0, now);
    return res.json({
      success: true,
      data: {
        [unit === "credits" ? "remainingCredits" : "remainingTokens"]: -1,
        unlimited: true,
        metered: config.LOCAL_USAGE_METERING,
        used,
        billingPeriodStart: startDate,
        billingPeriodEnd: endDate,
      },
    });
  };
}
