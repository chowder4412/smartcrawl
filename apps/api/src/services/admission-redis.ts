import Redis from "ioredis";
import { config } from "../config";
import { logger } from "../lib/logger";

// Separate connection so request admission never waits on job queue reconnects.
// Do not replay a timed-out increment on a subsequent connection.
export const admissionRedis = new Redis(
  config.REDIS_RATE_LIMIT_URL || config.REDIS_URL || "redis://127.0.0.1:6379",
  {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    autoResendUnfulfilledCommands: false,
    connectTimeout: 1500,
    commandTimeout: 1500,
    retryStrategy: n => Math.min(200 * n, 3000),
  },
);
let disconnected = false;
admissionRedis.on("ready", () => {
  disconnected = false;
});
admissionRedis.on("error", () => {
  if (!disconnected) {
    logger.warn("Admission Redis connection unavailable");
    disconnected = true;
  }
});
