import type { Request, Response } from "express";
import { config } from "../config";
import { admissionRedis } from "../services/admission-redis";
import { getRedisConnection } from "../services/queue-service";
import { nuqHealthCheck } from "../services/worker/nuq";
import { nuqFdbHealthCheck } from "../services/worker/nuq-fdb";

export function livenessController(_req: Request, res: Response) {
  res.status(200).json({ status: "ok" });
}

let probe: Promise<boolean> | undefined;
let nextCheck = 0;
let healthy = false;

async function ready() {
  // At most one probe is running, even when a dependency hangs past the
  // HTTP deadline. Coalesce concurrent callers and cache for one second.
  if (Date.now() < nextCheck) {
    return healthy;
  }
  if (!probe) {
    const redis = getRedisConnection();
    let timer: NodeJS.Timeout;
    const checks = Promise.allSettled([
      redis.ping().then(reply => reply === "PONG"),
      admissionRedis.ping().then(reply => reply === "PONG"),
      config.NUQ_BACKEND === "fdb" ? nuqFdbHealthCheck() : nuqHealthCheck(),
    ])
      .then(results =>
        results.every(result => result.status === "fulfilled" && result.value),
      )
      .finally(() => {
        clearTimeout(timer);
        probe = undefined;
      });

    // Keep the settled deadline promise until checks finish. Repeated health
    // requests during a hang must not add another timer or database query.
    probe = Promise.race([
      checks,
      new Promise<false>(resolve => {
        timer = setTimeout(() => resolve(false), 1800);
      }),
    ]).then(result => {
      healthy = result;
      nextCheck = Date.now() + 1000;
      return result;
    });
  }
  return probe;
}

export async function readinessController(req: Request, res: Response) {
  if (!req.app.locals.draining && (await ready()) && !req.app.locals.draining) {
    return res.status(200).json({ status: "ok" });
  }
  return res.status(503).json({ status: "unavailable" });
}
